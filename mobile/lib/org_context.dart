/// Organization context from the `my_context()` RPC (migration 0001).
/// Mirrors src/lib/org-context.ts: malformed entries are dropped, never trusted.
library;

enum HospitalRole { hospitalAdmin, supervisor, nurse }

HospitalRole? parseRole(Object? v) => switch (v) {
      'hospital_admin' => HospitalRole.hospitalAdmin,
      'supervisor' => HospitalRole.supervisor,
      'nurse' => HospitalRole.nurse,
      _ => null,
    };

class Membership {
  const Membership({
    required this.membershipId,
    required this.hospitalId,
    required this.hospitalName,
    required this.hospitalStatus,
    required this.role,
  });

  final String membershipId;
  final String hospitalId;
  final String hospitalName;
  final String hospitalStatus;
  final HospitalRole role;

  bool get usable => hospitalStatus == 'active';
}

class OrgContext {
  const OrgContext({required this.emailVerified, required this.memberships});

  final bool emailVerified;
  final List<Membership> memberships;

  List<Membership> get usable => memberships.where((m) => m.usable).toList();

  factory OrgContext.parse(Object? raw) {
    final obj = raw is Map ? raw : const {};
    final list = obj['memberships'] is List ? obj['memberships'] as List : const [];
    final memberships = <Membership>[];
    for (final item in list) {
      if (item is! Map) continue;
      final role = parseRole(item['role']);
      final id = item['membership_id'], hid = item['hospital_id'], name = item['hospital_name'];
      final status = item['hospital_status'];
      if (role == null || id is! String || hid is! String || name is! String) continue;
      if (status is! String || !const {'pending', 'active', 'suspended'}.contains(status)) continue;
      memberships.add(Membership(
          membershipId: id, hospitalId: hid, hospitalName: name, hospitalStatus: status, role: role));
    }
    return OrgContext(emailVerified: obj['email_verified'] == true, memberships: memberships);
  }

  /// The stored workspace if still usable, else the first usable one, else null (onboarding).
  Membership? resolve(String? storedHospitalId) {
    final u = usable;
    if (u.isEmpty) return null;
    return u.firstWhere((m) => m.hospitalId == storedHospitalId, orElse: () => u.first);
  }
}
