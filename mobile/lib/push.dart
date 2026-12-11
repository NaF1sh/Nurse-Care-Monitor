// Token-based FCM matches the server (HTTP v1 message.token). The newer FID register() API needs a
// different server send path, so it is deferred.
// ignore_for_file: deprecated_member_use
import 'dart:async';
import 'dart:io' show Platform;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart' show Color;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import 'repository.dart';

/// Push is optional: without Firebase configuration (google-services.json) the app still works and
/// shows new messages when opened. Pushes carry only an opaque notification_id, never content.
class PushService {
  PushService._();
  static final instance = PushService._();

  bool available = false;
  String? _token;
  final _opened = StreamController<String>.broadcast();
  final _received = StreamController<void>.broadcast();
  final _local = FlutterLocalNotificationsPlugin();

  /// Notification ids the user tapped (from background, terminated or foreground banners).
  Stream<String> get opened => _opened.stream;

  /// A push arrived while the app was open: refresh the inbox.
  Stream<void> get received => _received.stream;

  static const _urgent = AndroidNotificationChannel(
    'urgent',
    'Urgent messages',
    description: 'Urgent and critical messages from supervisors',
    importance: Importance.max,
    playSound: true,
    enableVibration: true,
    enableLights: true,
    ledColor: _brand,
  );
  static const _brand = Color(0xFF005859);
  static const _default = AndroidNotificationChannel(
    'default',
    'Messages',
    description: 'Messages from supervisors',
    playSound: true,
    importance: Importance.defaultImportance,
  );

  Future<void> init() async {
    try {
      await Firebase.initializeApp();
    } catch (e) {
      debugPrint('Push disabled: Firebase is not configured ($e)');
      return;
    }
    available = true;
    await _local.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('ic_stat_notify'),
      ),
      onDidReceiveNotificationResponse: (r) {
        if (r.payload != null) _opened.add(r.payload!);
      },
    );
    final android = _local
        .resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin
        >();
    await android?.createNotificationChannel(_urgent);
    await android?.createNotificationChannel(_default);

    FirebaseMessaging.onMessage.listen((m) {
      _received.add(null);
      final id = m.data['notification_id'];
      final n = m.notification;
      if (id is! String || n == null) return;
      final urgent = n.android?.channelId == 'urgent';
      final channel = urgent ? _urgent : _default;
      _local.show(
        id: id.hashCode,
        title: n.title,
        body: n.body,
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            channel.id,
            channel.name,
            channelDescription: channel.description,
            importance: channel.importance,
            priority: urgent ? Priority.max : Priority.defaultPriority,
            icon: 'ic_stat_notify',
            color: _brand,
            tag: id,
            playSound: true,
            enableVibration: true,
            category: AndroidNotificationCategory.message,
            styleInformation: BigTextStyleInformation(n.body ?? ''),
          ),
        ),
        payload: id,
      );
    });
    FirebaseMessaging.onMessageOpenedApp.listen(_handleOpen);
    final initial = await FirebaseMessaging.instance.getInitialMessage();
    if (initial != null) _handleOpen(initial);
  }

  void _handleOpen(RemoteMessage m) {
    final id = m.data['notification_id'];
    if (id is String) _opened.add(id);
  }

  /// Ask permission and register this device for the signed-in user.
  Future<void> register(Repository repo) async {
    if (!available) return;
    final settings = await FirebaseMessaging.instance.requestPermission();
    if (settings.authorizationStatus == AuthorizationStatus.denied) return;
    final token = await FirebaseMessaging.instance.getToken();
    if (token == null) return;
    _token = token;
    await repo.registerDevice(token, Platform.isIOS ? 'ios' : 'android');
    FirebaseMessaging.instance.onTokenRefresh.listen((t) {
      _token = t;
      repo.registerDevice(t, Platform.isIOS ? 'ios' : 'android');
    });
  }

  /// Called before sign-out so this phone stops receiving the previous user's messages.
  Future<void> unregister(Repository repo) async {
    final t = _token;
    if (!available || t == null) return;
    try {
      await repo.unregisterDevice(t);
    } catch (_) {}
    _token = null;
  }
}
