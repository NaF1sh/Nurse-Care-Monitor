import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../org_context.dart';
import '../push.dart';
import '../repository.dart';
import 'consent_screen.dart';
import 'inbox_screen.dart';
import 'overview_screen.dart';

const _workspaceKey = 'nursecare.active_hospital';

/// Resolves the workspace, then shows the nurse inbox and consent tabs.
/// Every state (loading, onboarding, wrong role, error) is explicit: no placeholder data.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  final repo = Repository(Supabase.instance.client);
  final _store = const FlutterSecureStorage();
  OrgContext? _ctx;
  Membership? _active;
  String? _nurseId;
  String? _error;
  bool _loading = true;
  int _tab = 0;
  int _unread = 0;
  final _inboxKey = GlobalKey<InboxScreenState>();
  StreamSubscription<String>? _openedSub;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    PushService.instance.register(repo).catchError((_) {});
    _openedSub = PushService.instance.opened.listen((id) {
      setState(() => _tab = 1);
      _inboxKey.currentState?.openById(id);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _openedSub?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _inboxKey.currentState?.refresh();
  }

  Future<void> _load({String? preferHospital}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final ctx = await repo.myContext();
      final stored = preferHospital ?? await _store.read(key: _workspaceKey);
      final active = ctx.resolve(stored);
      String? nurseId;
      if (active != null && active.role == HospitalRole.nurse) {
        nurseId = await repo.myNurseId(active);
      }
      if (!mounted) return;
      setState(() {
        _ctx = ctx;
        _active = active;
        _nurseId = nurseId;
        _loading = false;
      });
    } on PostgrestException catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.code == 'PGRST202'
            ? 'This server has not been upgraded for the mobile app yet.'
            : 'Could not load your workspace.';
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = 'Could not load your workspace. Check your connection.';
      });
    }
  }

  Future<void> _switchWorkspace(Membership m) async {
    await _store.write(key: _workspaceKey, value: m.hospitalId);
    await _load(preferHospital: m.hospitalId);
  }

  Future<void> _signOut() async {
    await PushService.instance.unregister(repo);
    await _store.delete(key: _workspaceKey);
    await Supabase.instance.client.auth.signOut();
  }

  @override
  Widget build(BuildContext context) {
    final active = _active;
    final workspaces = _ctx?.usable ?? const <Membership>[];
    return Scaffold(
      appBar: AppBar(
        title: Text(active?.hospitalName ?? 'NurseCare Monitor'),
        actions: [
          if (workspaces.length > 1)
            PopupMenuButton<Membership>(
              tooltip: 'Switch hospital',
              icon: const Icon(Icons.swap_horiz),
              onSelected: _switchWorkspace,
              itemBuilder: (_) => [
                for (final m in workspaces)
                  CheckedPopupMenuItem(
                    value: m,
                    checked: m.hospitalId == active?.hospitalId,
                    child: Text(m.hospitalName),
                  ),
              ],
            ),
          IconButton(
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout),
            onPressed: _signOut,
          ),
        ],
      ),
      body: _body(),
      bottomNavigationBar: _nurseId == null
          ? null
          : NavigationBar(
              selectedIndex: _tab,
              onDestinationSelected: (i) => setState(() => _tab = i),
              destinations: [
                const NavigationDestination(
                  icon: Icon(Icons.dashboard_outlined),
                  selectedIcon: Icon(Icons.dashboard),
                  label: 'Overview',
                ),
                NavigationDestination(
                  icon: Badge(
                    isLabelVisible: _unread > 0,
                    label: Text('$_unread'),
                    child: const Icon(Icons.inbox_outlined),
                  ),
                  selectedIcon: Badge(
                    isLabelVisible: _unread > 0,
                    label: Text('$_unread'),
                    child: const Icon(Icons.inbox),
                  ),
                  label: 'Requests',
                ),
                const NavigationDestination(
                  icon: Icon(Icons.privacy_tip_outlined),
                  selectedIcon: Icon(Icons.privacy_tip),
                  label: 'Consent',
                ),
              ],
            ),
    );
  }

  Widget _body() {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return _Message(icon: Icons.cloud_off, text: _error!, onRetry: _load);
    }
    final active = _active;
    if (active == null) {
      final verified = _ctx?.emailVerified ?? false;
      final hasInactive = (_ctx?.memberships ?? const []).isNotEmpty;
      return _Message(
        icon: Icons.domain_disabled,
        text: hasInactive
            ? 'Your hospital workspace is currently unavailable. Contact your hospital administrator.'
            : verified
            ? 'Your account is not yet a member of a hospital. Ask your administrator for an invitation.'
            : 'Verify your email address, then ask your administrator for an invitation.',
        onRetry: _load,
      );
    }
    if (active.role != HospitalRole.nurse) {
      return const _Message(
        icon: Icons.desktop_windows_outlined,
        text: 'Supervisor and administrator screens are coming to the app soon. Please use the website for now.',
      );
    }
    final nurseId = _nurseId;
    if (nurseId == null) {
      return _Message(
        icon: Icons.badge_outlined,
        text: 'Your nurse profile is not linked to your account yet. Ask your hospital administrator to link it.',
        onRetry: _load,
      );
    }
    return IndexedStack(
      index: _tab,
      children: [
        OverviewScreen(
          key: ValueKey('overview-${active.hospitalId}'),
          repo: repo,
          membership: active,
          nurseId: nurseId,
          openRequests: () => setState(() => _tab = 1),
        ),
        InboxScreen(
          key: _inboxKey,
          repo: repo,
          membership: active,
          nurseId: nurseId,
          onUnreadChanged: (c) {
            if (mounted && c != _unread) setState(() => _unread = c);
          },
        ),
        ConsentScreen(repo: repo, nurseId: nurseId),
      ],
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({required this.icon, required this.text, this.onRetry});
  final IconData icon;
  final String text;
  final Future<void> Function()? onRetry;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 48, color: Theme.of(context).colorScheme.outline),
          const SizedBox(height: 16),
          Text(text, textAlign: TextAlign.center),
          if (onRetry != null) ...[
            const SizedBox(height: 16),
            OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
          ],
        ],
      ),
    ),
  );
}
