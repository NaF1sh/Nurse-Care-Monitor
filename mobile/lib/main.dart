import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'push.dart';
import 'screens/home_screen.dart';
import 'screens/sign_in_screen.dart';
import 'secure_storage.dart';

// Public (publishable) values, supplied with --dart-define-from-file=config/app.json.
const supabaseUrl = String.fromEnvironment('SUPABASE_URL');
const supabaseKey = String.fromEnvironment('SUPABASE_PUBLISHABLE_KEY');

const brandTeal = Color(0xFF005859);
const brandInk = Color(0xFF08242D);

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (supabaseUrl.isEmpty || supabaseKey.isEmpty) {
    runApp(const _ConfigMissing());
    return;
  }
  await Supabase.initialize(
    url: supabaseUrl,
    publishableKey: supabaseKey,
    authOptions: FlutterAuthClientOptions(localStorage: SecureSessionStorage()),
  );
  await PushService.instance.init();
  runApp(const NurseCareApp());
}

class NurseCareApp extends StatelessWidget {
  const NurseCareApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'NurseCare Monitor',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: brandTeal, primary: brandTeal),
        useMaterial3: true,
      ),
      home: StreamBuilder<AuthState>(
        stream: Supabase.instance.client.auth.onAuthStateChange,
        builder: (context, _) {
          final session = Supabase.instance.client.auth.currentSession;
          return session == null ? const SignInScreen() : HomeScreen(key: ValueKey(session.user.id));
        },
      ),
    );
  }
}

class _ConfigMissing extends StatelessWidget {
  const _ConfigMissing();

  @override
  Widget build(BuildContext context) => const MaterialApp(
        home: Scaffold(
          body: Center(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Text('Build configuration missing. Run with --dart-define-from-file=config/app.json'),
            ),
          ),
        ),
      );
}
