import 'package:material_ui/material_ui.dart';

import '../repository.dart';

/// Only the nurse can grant or withdraw consent (enforced by grant_consent / revoke_consent).
class ConsentScreen extends StatefulWidget {
  const ConsentScreen({super.key, required this.repo, required this.nurseId});
  final Repository repo;
  final String nurseId;

  @override
  State<ConsentScreen> createState() => _ConsentScreenState();
}

class _ConsentScreenState extends State<ConsentScreen> {
  ConsentState? _state;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final s = await widget.repo.consent(widget.nurseId);
      if (mounted) setState(() => _state = s);
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not load your consent settings.');
    }
  }

  Future<void> _set(String purpose, bool granted) async {
    if (!granted) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Withdraw consent?'),
          content: const Text(
              'Future data will no longer be collected or shared for this purpose. Data collected earlier is kept under your hospital\'s retention policy and is no longer shown to supervisors.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Withdraw')),
          ],
        ),
      );
      if (ok != true) return;
    }
    setState(() => _busy = true);
    try {
      await widget.repo.setConsent(widget.nurseId, purpose, granted);
      await _load();
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Could not update consent.')));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _state;
    if (s == null) {
      return Center(child: _error != null ? Text(_error!) : const CircularProgressIndicator());
    }
    return ListView(
      padding: const EdgeInsets.symmetric(vertical: 8),
      children: [
        SwitchListTile(
          title: const Text('Wellbeing monitoring'),
          subtitle: const Text('Allow your wearable readings to be collected and analysed for stress.'),
          value: s.monitoring,
          onChanged: _busy ? null : (v) => _set('physiological_monitoring', v),
        ),
        SwitchListTile(
          title: const Text('Share wellbeing summaries'),
          subtitle: const Text(
              'Allow your current supervisors to see stress summaries (never raw readings). Both switches must be on for supervisors to see summaries.'),
          value: s.summarySharing,
          onChanged: _busy ? null : (v) => _set('wellbeing_summary_sharing', v),
        ),
        const Padding(
          padding: EdgeInsets.all(16),
          child: Text('Consent version $consentVersion. You can change this at any time.'),
        ),
      ],
    );
  }
}
