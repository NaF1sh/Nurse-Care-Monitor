import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:nursecare_mobile/org_context.dart';
import 'package:nursecare_mobile/repository.dart';
import 'package:nursecare_mobile/screens/account_card.dart';

const membership = Membership(
  membershipId: 'member-a',
  hospitalId: 'hospital-a',
  hospitalName: 'Test hospital',
  hospitalStatus: 'active',
  role: HospitalRole.nurse,
);

class AccountRepository extends Repository {
  AccountRepository()
    : super(
        SupabaseClient(
          'https://example.com',
          'test-key',
          authOptions: const AuthClientOptions(autoRefreshToken: false),
        ),
      );
  Map<String, String?> details = {};
  bool fail = false;
  @override
  Future<Map<String, String?>> accountIdentity(
    Membership m,
    String nurseId,
  ) async {
    expect(m.membershipId, 'member-a');
    expect(nurseId, 'linked-nurse');
    if (fail) throw StateError('offline');
    return details;
  }
}

void main() {
  testWidgets(
    'shows linked identity, membership role and expandable email on a narrow screen',
    (tester) async {
      tester.view.physicalSize = const Size(320, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final repo = AccountRepository()
        ..details = {
          'name': 'A long actual nurse name that wraps',
          'code': 'RN-42',
          'ward': 'Emergency department',
          'email': 'nurse@example.test',
        };
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: AccountCard(
                repo: repo,
                membership: membership,
                nurseId: 'linked-nurse',
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(repo.details['name']!), findsOneWidget);
      expect(find.text('Nurse ID: RN-42'), findsOneWidget);
      expect(find.text('Hospital: Test hospital'), findsOneWidget);
      expect(find.text('Assigned ward: Emergency department'), findsOneWidget);
      expect(find.text('Account role: Nurse'), findsOneWidget);
      await tester.tap(find.text('Account details'));
      await tester.pumpAndSettle();
      expect(find.text('Signed-in email: nurse@example.test'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('missing details and failed reads remain usable and retry', (
    tester,
  ) async {
    final repo = AccountRepository()..fail = true;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AccountCard(
            repo: repo,
            membership: membership,
            nurseId: 'linked-nurse',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Retry account details'), findsOneWidget);
    expect(find.text('Hospital: Test hospital'), findsOneWidget);
    repo.fail = false;
    await tester.tap(find.text('Retry account details'));
    await tester.pumpAndSettle();
    expect(find.text('Name unavailable'), findsOneWidget);
    expect(find.text('Nurse ID: Not provided'), findsOneWidget);
    expect(find.text('Assigned ward: Not provided'), findsOneWidget);
    expect(find.text('Retry account details'), findsNothing);
  });
}
