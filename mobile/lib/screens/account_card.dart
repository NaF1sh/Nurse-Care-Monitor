import 'package:material_ui/material_ui.dart';

import '../org_context.dart';
import '../repository.dart';

/// Account details load independently of requests, predictions and consent.
class AccountCard extends StatefulWidget {
  const AccountCard({
    super.key,
    required this.repo,
    required this.membership,
    required this.nurseId,
  });
  final Repository repo;
  final Membership membership;
  final String nurseId;

  @override
  State<AccountCard> createState() => _AccountCardState();
}

class _AccountCardState extends State<AccountCard> {
  late Future<Map<String, String?>> _identity;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  void _refresh() {
    _identity = widget.repo.accountIdentity(widget.membership, widget.nurseId);
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<Map<String, String?>>(
    future: _identity,
    builder: (context, snapshot) {
      final data = snapshot.data ?? const <String, String?>{};
      final loading = snapshot.connectionState != ConnectionState.done;
      final theme = Theme.of(context);
      final role = switch (widget.membership.role) {
        HospitalRole.nurse => 'Nurse',
        HospitalRole.supervisor => 'Supervisor',
        HospitalRole.hospitalAdmin => 'Hospital administrator',
      };
      return Card(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    backgroundColor: theme.colorScheme.primaryContainer,
                    foregroundColor: theme.colorScheme.primary,
                    child: const Icon(Icons.person_outline),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('My account', style: theme.textTheme.labelLarge),
                        Text(
                          data['name'] ??
                              (loading
                                  ? 'Loading account…'
                                  : 'Name unavailable'),
                          style: theme.textTheme.titleLarge,
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              Text(
                'Nurse ID: ${data['code'] ?? (loading ? 'Loading…' : 'Not provided')}',
              ),
              const SizedBox(height: 6),
              Text(
                'Hospital: ${widget.membership.hospitalName.trim().isEmpty ? 'Not provided' : widget.membership.hospitalName}',
              ),
              const SizedBox(height: 6),
              Text(
                'Assigned ward: ${data['ward'] ?? (loading ? 'Loading…' : 'Not provided')}',
              ),
              const SizedBox(height: 6),
              Text('Account role: $role'),
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: const Text('Account details'),
                childrenPadding: const EdgeInsets.only(bottom: 8),
                expandedAlignment: Alignment.centerLeft,
                children: [
                  Text(
                    'Signed-in email: ${data['email'] ?? (loading ? 'Loading…' : 'Unavailable')}',
                  ),
                ],
              ),
              if (snapshot.hasError) ...[
                const Text(
                  'Could not load your profile. Your requests and consent are still available.',
                ),
                TextButton(
                  onPressed: () => setState(_refresh),
                  child: const Text('Retry account details'),
                ),
              ],
            ],
          ),
        ),
      );
    },
  );
}
