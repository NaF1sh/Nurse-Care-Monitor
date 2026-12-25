import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../org_context.dart';
import '../repository.dart';
import 'account_card.dart';

class OverviewScreen extends StatefulWidget {
  const OverviewScreen({
    super.key,
    required this.repo,
    required this.membership,
    required this.nurseId,
    required this.openRequests,
  });
  final Repository repo;
  final Membership membership;
  final String nurseId;
  final VoidCallback openRequests;
  @override
  State<OverviewScreen> createState() => _OverviewScreenState();
}

class _OverviewScreenState extends State<OverviewScreen>
    with WidgetsBindingObserver {
  List<Map<String, dynamic>>? _history;
  List<NurseNotification>? _messages;
  SimulatedBand? _band;
  String? _error;
  Timer? _timer;
  bool _loading = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) => _load());
  }

  @override
  void dispose() {
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  Future<void> _load() async {
    if (_loading) return;
    _loading = true;
    try {
      final history = await widget.repo.stressHistory(
        widget.membership,
        widget.nurseId,
      );
      final messages = await widget.repo.inbox(
        widget.membership,
        widget.nurseId,
      );
      final band = await widget.repo.simulatedBand(
        widget.membership,
        widget.nurseId,
      );
      if (!mounted) return;
      setState(() {
        _band = band;
        _history = history;
        _messages = messages;
        _error = null;
      });
    } catch (_) {
      if (mounted) {
        setState(
          () => _error = 'Could not refresh your overview. Pull down to retry.',
        );
      }
    } finally {
      _loading = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final history = _history ?? [];
    final latest = history.isEmpty ? null : history.first;
    final at = DateTime.tryParse(latest?['created_at']?.toString() ?? '');
    final stale = at == null || DateTime.now().difference(at).inMinutes >= 5;
    final valid = latest?['api_status'] == 'ok';
    final level = latest?['stress_level']?.toString();
    final label = stale || !valid ? 'No current estimate' : stressLabel(level);
    final pending = (_messages ?? []).where((n) => n.awaitingResponse).length;
    final counts = <String, int>{'normal': 0, 'moderate': 0, 'high': 0};
    for (final row in history) {
      if (row['api_status'] != 'ok') continue;
      final key = row['stress_level'];
      if (counts.containsKey(key)) counts[key as String] = counts[key]! + 1;
    }
    final total = counts.values.fold(0, (a, b) => a + b);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(20),
        children: [
          AccountCard(
            key: ValueKey(
              '${widget.membership.membershipId}-${widget.nurseId}',
            ),
            repo: widget.repo,
            membership: widget.membership,
            nurseId: widget.nurseId,
          ),
          const SizedBox(height: 24),
          Text(
            'My overview',
            style: Theme.of(context).textTheme.headlineMedium,
          ),
          const SizedBox(height: 8),
          const Text('Your wellbeing and requests, in one place.'),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Text(_error!),
            ),
          const SizedBox(height: 20),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Latest stress estimate'),
                  const SizedBox(height: 8),
                  Text(label, style: Theme.of(context).textTheme.headlineSmall),
                  if (at != null)
                    Text(
                      'Recorded ${at.toLocal().toString().substring(0, 16)}',
                    ),
                  const SizedBox(height: 8),
                  const Text(
                    'An estimate, not a diagnosis or a measure of fitness for duty.',
                  ),
                ],
              ),
            ),
          ),
          if (_band != null) ...[
            const SizedBox(height: 12),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Simulated band ${_band!.code} (test hospital)'),
                    const SizedBox(height: 8),
                    Text(
                      _band!.label(DateTime.now()),
                      style: Theme.of(context).textTheme.headlineSmall,
                    ),
                    if (_band!.resultAt != null)
                      Text(
                        'Model result ${_band!.resultAt!.toLocal().toString().substring(0, 16)}',
                      ),
                    const SizedBox(height: 8),
                    const Text(
                      'Simulated readings, not measurements. The level is the AI model\'s output on them, not a diagnosis, and it is not stored in your hospital records.',
                    ),
                  ],
                ),
              ),
            ),
          ],
          const SizedBox(height: 12),
          Card(
            child: ListTile(
              leading: const Icon(Icons.assignment_outlined),
              title: Text('$pending requests awaiting your reply'),
              subtitle: const Text(
                'Review the location and instructions before accepting.',
              ),
              trailing: const Icon(Icons.chevron_right),
              onTap: widget.openRequests,
            ),
          ),
          const SizedBox(height: 24),
          Text(
            'Recent stress history',
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: 8),
          const Text(
            'Up to 100 latest records. Bars show numbers of estimates, not time spent stressed.',
          ),
          const SizedBox(height: 16),
          if (total == 0)
            const Text('No valid stress estimates available yet.'),
          for (final entry in counts.entries)
            Padding(
              padding: const EdgeInsets.only(bottom: 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${stressLabel(entry.key)}: ${entry.value}'),
                  const SizedBox(height: 6),
                  LinearProgressIndicator(
                    value: total == 0 ? 0 : entry.value / total,
                    minHeight: 10,
                    color: entry.key == 'normal'
                        ? const Color(0xFF005859)
                        : entry.key == 'moderate'
                        ? const Color(0xFFAD7100)
                        : const Color(0xFFB5473A),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

String stressLabel(String? level) => switch (level) {
  'normal' => 'Normal',
  'moderate' => 'Moderate',
  'high' => 'High',
  _ => 'Unavailable',
};
