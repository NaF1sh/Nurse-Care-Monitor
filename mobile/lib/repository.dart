import 'package:supabase_flutter/supabase_flutter.dart';

import 'org_context.dart';

/// All data access. Authorization is enforced by the database (RLS + RPCs); this only asks.
class NurseNotification {
  NurseNotification.fromRow(Map<String, dynamic> r)
    : id = r['id'] as String,
      category = r['category'] as String,
      priority = r['priority'] as String,
      subject = r['subject'] as String,
      message = r['message'] as String,
      requiresAck = r['requires_ack'] == true,
      createdAt = DateTime.parse(r['created_at'] as String).toLocal(),
      readAt = r['read_at'] == null
          ? null
          : DateTime.parse(r['read_at'] as String),
      response = r['response'] as String?;

  final String id, category, priority, subject, message;
  final bool requiresAck;
  final DateTime createdAt;
  final DateTime? readAt;
  final String? response;

  bool get urgent => priority != 'normal';
  bool get awaitingResponse => requiresAck && response == null;
}

class SimulatedBand {
  SimulatedBand.fromRow(Map<String, dynamic> r)
    : code = r['code'] as String,
      phase = r['phase'] as String? ?? 'idle',
      stressLevel = r['stress_level'] as String?,
      resultAt = DateTime.tryParse(r['result_at']?.toString() ?? '');

  final String code, phase;
  final String? stressLevel;
  final DateTime? resultAt;

  /// Same rule as the website: only a model result from the last 5 minutes counts.
  String label(DateTime now) {
    if (phase == 'calibrating') return 'Calibrating';
    if (phase != 'prediction' || stressLevel == null || resultAt == null) {
      return 'Waiting for the model';
    }
    final age = now.difference(resultAt!);
    if (age.isNegative || age.inMinutes >= 5) return 'No current result';
    return switch (stressLevel) {
      'normal' => 'Normal',
      'moderate' => 'Moderate',
      'high' => 'High',
      _ => 'Unavailable',
    };
  }
}

class ConsentState {
  const ConsentState({required this.monitoring, required this.summarySharing});
  final bool monitoring, summarySharing;
}

const consentVersion = 'v1';

class Repository {
  Repository(this.db);
  final SupabaseClient db;

  /// Read only the signed-in profile and the active membership's nurse mapping.
  Future<Map<String, String?>> accountIdentity(
    Membership m,
    String nurseId,
  ) async {
    final user = db.auth.currentUser;
    if (user == null) throw StateError('Not signed in');
    final nurse = await db
        .from('nurses')
        .select('full_name, nurse_code, ward')
        .eq('hospital_id', m.hospitalId)
        .eq('membership_id', m.membershipId)
        .eq('id', nurseId)
        .maybeSingle();
    final profile = await db
        .from('profiles')
        .select('full_name')
        .eq('id', user.id)
        .maybeSingle();
    String? value(Object? raw) =>
        raw is String && raw.trim().isNotEmpty ? raw.trim() : null;
    return {
      'name': value(nurse?['full_name']) ?? value(profile?['full_name']),
      'code': value(nurse?['nurse_code']),
      'ward': value(nurse?['ward']),
      'email': value(user.email),
    };
  }

  Future<OrgContext> myContext() async =>
      OrgContext.parse(await db.rpc('my_context'));

  /// The caller's own nurse record in this hospital (RLS returns only rows they may see).
  Future<String?> myNurseId(Membership m) async {
    final rows = await db
        .from('nurses')
        .select('id')
        .eq('hospital_id', m.hospitalId)
        .eq('membership_id', m.membershipId)
        .limit(1);
    return rows.isEmpty ? null : rows.first['id'] as String;
  }

  Future<List<NurseNotification>> inbox(Membership m, String nurseId) async {
    final rows = await db
        .from('nurse_notifications')
        .select(
          'id, category, priority, subject, message, requires_ack, created_at, read_at, response',
        )
        .eq('hospital_id', m.hospitalId)
        .eq('nurse_id', nurseId)
        .order('created_at', ascending: false)
        .limit(100);
    return rows.map(NurseNotification.fromRow).toList();
  }

  Future<void> markRead(String id) =>
      db.rpc('mark_notification_read', params: {'_notification_id': id});

  Future<List<Map<String, dynamic>>> stressHistory(
    Membership m,
    String nurseId,
  ) async {
    return await db
        .from('predictions')
        .select('stress_level, created_at, api_status')
        .eq('hospital_id', m.hospitalId)
        .eq('nurse_id', nurseId)
        .order('created_at', ascending: false)
        .limit(100);
  }

  /// The nurse's own simulated band in a TEST hospital (migration 0009), or null.
  /// Simulated readings and the model's results on them are not hospital records.
  /// Missing tables (migration not applied) or no link also give null.
  Future<SimulatedBand?> simulatedBand(Membership m, String nurseId) async {
    try {
      final links = await db
          .from('simulated_band_links')
          .select('band_code')
          .eq('hospital_id', m.hospitalId)
          .eq('nurse_id', nurseId)
          .limit(1);
      if (links.isEmpty) return null;
      final code = links.first['band_code'] as String;
      final rows = await db
          .from('demo_band_state')
          .select('code, phase, stress_level, result_at')
          .eq('code', code)
          .limit(1);
      if (rows.isEmpty) return null;
      return SimulatedBand.fromRow(rows.first);
    } catch (_) {
      return null;
    }
  }

  Future<void> respond(String id, String response) => db.rpc(
    'respond_to_notification',
    params: {'_notification_id': id, '_response': response},
  );

  Future<ConsentState> consent(String nurseId) async {
    final rows = await db
        .from('consent_records')
        .select('purpose')
        .eq('nurse_id', nurseId)
        .isFilter('revoked_at', null);
    final purposes = rows.map((r) => r['purpose']).toSet();
    return ConsentState(
      monitoring: purposes.contains('physiological_monitoring'),
      summarySharing: purposes.contains('wellbeing_summary_sharing'),
    );
  }

  Future<void> setConsent(String nurseId, String purpose, bool granted) =>
      granted
      ? db.rpc(
          'grant_consent',
          params: {
            '_nurse_id': nurseId,
            '_purpose': purpose,
            '_version': consentVersion,
          },
        )
      : db.rpc(
          'revoke_consent',
          params: {'_nurse_id': nurseId, '_purpose': purpose},
        );

  Future<void> registerDevice(String token, String platform) => db.rpc(
    'register_push_device',
    params: {'_token': token, '_platform': platform},
  );

  Future<void> unregisterDevice(String token) =>
      db.rpc('unregister_push_device', params: {'_token': token});
}
