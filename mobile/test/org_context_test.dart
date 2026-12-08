import 'package:flutter_test/flutter_test.dart';
import 'package:nursecare_mobile/org_context.dart';
import 'package:nursecare_mobile/repository.dart';
import 'package:nursecare_mobile/screens/inbox_screen.dart';

Map<String, Object?> membership(String id, {String status = 'active', String role = 'nurse'}) => {
      'membership_id': 'm-$id',
      'hospital_id': id,
      'hospital_name': 'Hospital $id',
      'hospital_status': status,
      'role': role,
    };

void main() {
  group('OrgContext', () {
    test('drops malformed memberships', () {
      final ctx = OrgContext.parse({
        'email_verified': true,
        'memberships': [membership('a'), {...membership('b'), 'role': 'owner'}, {'hospital_id': 'c'}, null],
      });
      expect(ctx.memberships.map((m) => m.hospitalId), ['a']);
      expect(ctx.emailVerified, isTrue);
      expect(OrgContext.parse('garbage').memberships, isEmpty);
    });

    test('keeps a stored workspace only while it is active', () {
      final ctx = OrgContext.parse({
        'memberships': [membership('a'), membership('b', role: 'supervisor'), membership('c', status: 'suspended')],
      });
      expect(ctx.resolve('b')?.role, HospitalRole.supervisor);
      expect(ctx.resolve('c')?.hospitalId, 'a');
      expect(ctx.resolve(null)?.hospitalId, 'a');
      expect(OrgContext.parse({'memberships': [membership('x', status: 'suspended')]}).resolve('x'), isNull);
    });
  });

  test('notification rows map to reply state', () {
    final n = NurseNotification.fromRow({
      'id': 'n1',
      'category': 'break_coverage',
      'priority': 'urgent',
      'subject': 'Cover',
      'message': 'Can you cover ICU bay 2?',
      'requires_ack': true,
      'created_at': '2026-12-08T10:00:00Z',
      'read_at': null,
      'response': null,
    });
    expect(n.urgent, isTrue);
    expect(n.awaitingResponse, isTrue);
  });

  test('formatWhen', () {
    final now = DateTime(2026, 12, 8, 12);
    expect(formatWhen(now.subtract(const Duration(seconds: 10)), now: now), 'now');
    expect(formatWhen(now.subtract(const Duration(minutes: 5)), now: now), '5m');
    expect(formatWhen(now.subtract(const Duration(hours: 3)), now: now), '3h');
    expect(formatWhen(DateTime(2026, 12, 1), now: now), '1/12');
  });
}
