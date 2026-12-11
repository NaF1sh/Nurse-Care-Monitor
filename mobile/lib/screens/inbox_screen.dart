import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../org_context.dart';
import '../push.dart';
import '../repository.dart';
import 'notification_detail_screen.dart';

class InboxScreen extends StatefulWidget {
  const InboxScreen({
    super.key,
    required this.repo,
    required this.membership,
    required this.nurseId,
    this.onUnreadChanged,
  });
  final Repository repo;

  /// Messages not yet opened or still waiting for a reply; drives the tab badge.
  final ValueChanged<int>? onUnreadChanged;
  final Membership membership;
  final String nurseId;

  @override
  State<InboxScreen> createState() => InboxScreenState();
}

class InboxScreenState extends State<InboxScreen> {
  List<NurseNotification>? _items;
  String? _error;
  Timer? _poll;
  StreamSubscription<void>? _pushSub;
  String? _pendingOpen;

  @override
  void initState() {
    super.initState();
    refresh();
    // Fallback when push is unavailable; pushes trigger an immediate refresh.
    _poll = Timer.periodic(const Duration(seconds: 15), (_) => refresh());
    _pushSub = PushService.instance.received.listen((_) => refresh());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _pushSub?.cancel();
    super.dispose();
  }

  Future<void> refresh() async {
    try {
      final items = await widget.repo.inbox(widget.membership, widget.nurseId);
      if (!mounted) return;
      setState(() {
        _items = items;
        _error = null;
      });
      widget.onUnreadChanged?.call(
        items.where((n) => n.readAt == null || n.awaitingResponse).length,
      );
      final pending = _pendingOpen;
      if (pending != null) {
        _pendingOpen = null;
        openById(pending);
      }
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not load messages.');
    }
  }

  /// Opens a message from a tapped push. Unknown ids are refreshed once, then ignored.
  void openById(String id) {
    final match = _items?.where((n) => n.id == id).firstOrNull;
    if (match != null) {
      _open(match);
    } else if (_pendingOpen == null) {
      _pendingOpen = id;
      refresh().then((_) => _pendingOpen = null);
    }
  }

  Future<void> _open(NurseNotification n) async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) =>
            NotificationDetailScreen(repo: widget.repo, notification: n),
      ),
    );
    refresh();
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    if (items == null && _error == null) {
      return const Center(child: CircularProgressIndicator());
    }
    return RefreshIndicator(
      onRefresh: refresh,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          const ListTile(
            title: Text('Requests & messages'),
            subtitle: Text('Open a request to review its details and reply.'),
          ),
          if (!PushService.instance.available)
            const ListTile(
              dense: true,
              leading: Icon(Icons.notifications_off_outlined),
              title: Text(
                'Push notifications are not set up on this build. New messages appear here.',
              ),
            ),
          if (_error != null)
            ListTile(
              leading: const Icon(Icons.error_outline),
              title: Text(_error!),
            ),
          if (items != null && items.isEmpty)
            Padding(
              padding: const EdgeInsets.all(48),
              child: Column(
                children: [
                  Opacity(
                    opacity: 0.5,
                    child: Image.asset(
                      'assets/emblem.png',
                      width: 72,
                      height: 72,
                    ),
                  ),
                  const SizedBox(height: 16),
                  const Text('No messages yet.'),
                ],
              ),
            ),
          for (final n
              in [...?items]..sort((a, b) {
                final pending = (b.awaitingResponse ? 1 : 0).compareTo(
                  a.awaitingResponse ? 1 : 0,
                );
                return pending != 0
                    ? pending
                    : b.createdAt.compareTo(a.createdAt);
              }))
            _Tile(n: n, onTap: () => _open(n)),
        ],
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({required this.n, required this.onTap});
  final NurseNotification n;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final unread = n.readAt == null;
    return ListTile(
      onTap: onTap,
      leading: CircleAvatar(
        backgroundColor: n.urgent
            ? scheme.errorContainer
            : scheme.primaryContainer,
        child: Icon(
          n.urgent ? Icons.priority_high : Icons.mail_outline,
          color: n.urgent ? scheme.onErrorContainer : scheme.onPrimaryContainer,
        ),
      ),
      title: Row(
        children: [
          if (unread)
            Container(
              width: 8,
              height: 8,
              margin: const EdgeInsets.only(right: 6),
              decoration: BoxDecoration(
                color: scheme.primary,
                shape: BoxShape.circle,
              ),
            ),
          Expanded(
            child: Text(
              n.subject,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontWeight: unread ? FontWeight.bold : FontWeight.normal,
              ),
            ),
          ),
        ],
      ),
      subtitle: Text(
        '${categoryLabels[n.category] ?? 'Message'} · ${n.message}',
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
      ),
      trailing: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Text(
            formatWhen(n.createdAt),
            style: Theme.of(context).textTheme.bodySmall,
          ),
          if (n.awaitingResponse)
            Text(
              'Reply needed',
              style: TextStyle(color: scheme.error, fontSize: 12),
            )
          else if (n.response != null)
            Text(n.response!, style: Theme.of(context).textTheme.bodySmall),
        ],
      ),
    );
  }
}

String formatWhen(DateTime t, {DateTime? now}) {
  final d = (now ?? DateTime.now()).difference(t);
  if (d.inMinutes < 1) return 'now';
  if (d.inHours < 1) return '${d.inMinutes}m';
  if (d.inDays < 1) return '${d.inHours}h';
  return '${t.day}/${t.month}';
}
