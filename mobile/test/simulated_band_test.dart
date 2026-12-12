import 'package:flutter_test/flutter_test.dart';
import 'package:nursecare_mobile/repository.dart';

void main() {
  final now = DateTime.utc(2026, 12, 12, 12);
  SimulatedBand band(String phase, String? level, DateTime? at) =>
      SimulatedBand.fromRow({
        'code': 'N-005',
        'phase': phase,
        'stress_level': level,
        'result_at': at?.toIso8601String(),
      });

  test('shows a fresh model result', () {
    expect(band('prediction', 'high', now.subtract(const Duration(minutes: 1))).label(now), 'High');
  });
  test('never shows a stale result as current', () {
    expect(band('prediction', 'high', now.subtract(const Duration(minutes: 6))).label(now), 'No current result');
  });
  test('reports calibration and missing results', () {
    expect(band('calibrating', null, null).label(now), 'Calibrating');
    expect(band('error', null, null).label(now), 'Waiting for the model');
  });
}
