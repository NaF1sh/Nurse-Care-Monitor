import 'package:material_ui/material_ui.dart';

import '../repository.dart';

const categoryLabels = {
  'check_in': 'Check-in',
  'assistance': 'Assistance',
  'break_coverage': 'Break coverage',
  'announcement': 'Announcement',
  'supervisor_msg': 'Supervisor message',
};

class NotificationDetailScreen extends StatefulWidget {
  const NotificationDetailScreen({super.key, required this.repo, required this.notification});
  final Repository repo;
  final NurseNotification notification;

  @override
  State<NotificationDetailScreen> createState() => _NotificationDetailScreenState();
}

class _NotificationDetailScreenState extends State<NotificationDetailScreen> {
  late String? _response = widget.notification.response;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    if (widget.notification.readAt == null) widget.repo.markRead(widget.notification.id).catchError((_) {});
  }

  Future<void> _respond(String response) async {
    setState(() => _busy = true);
    try {
      await widget.repo.respond(widget.notification.id, response);
      if (mounted) setState(() => _response = response);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Could not send your reply. Try again.')));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final n = widget.notification;
    final theme = Theme.of(context);
    final needsReply = n.requiresAck && _response == null;
    return Scaffold(
      appBar: AppBar(title: Text(categoryLabels[n.category] ?? 'Message')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          if (n.urgent)
            Chip(
              avatar: const Icon(Icons.priority_high, size: 18),
              label: Text(n.priority == 'critical' ? 'Critical' : 'Urgent'),
              backgroundColor: theme.colorScheme.errorContainer,
            ),
          Text(n.subject, style: theme.textTheme.headlineSmall),
          const SizedBox(height: 4),
          Text(n.createdAt.toString().substring(0, 16), style: theme.textTheme.bodySmall),
          const SizedBox(height: 20),
          Text(n.message, style: theme.textTheme.bodyLarge),
          const SizedBox(height: 32),
          if (needsReply) ...[
            if (n.category == 'break_coverage' || n.category == 'assistance') ...[
              FilledButton(onPressed: _busy ? null : () => _respond('accepted'), child: const Text('Accept')),
              const SizedBox(height: 8),
              OutlinedButton(onPressed: _busy ? null : () => _respond('declined'), child: const Text('Decline')),
            ] else
              FilledButton(onPressed: _busy ? null : () => _respond('acknowledged'), child: const Text('Acknowledge')),
          ] else if (_response != null)
            ListTile(
              leading: const Icon(Icons.check_circle_outline),
              title: Text('You replied: $_response'),
            ),
        ],
      ),
    );
  }
}
