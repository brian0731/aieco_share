import 'package:aieco_share/lifebuoy_service_order.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'newer updates come first and missing dates preserve original order',
    () {
      final services = <Map<String, dynamic>>[
        {'id': 'unknown-1'},
        {'id': 'old', 'updated_at': '2026-12-05T05:00:00Z'},
        {'id': 'new', 'updated_at': '2026-12-06T05:00:00Z'},
        {'id': 'legacy', 'completed_at': '2026-12-05T09:00:00Z'},
        {'id': 'same', 'updated_at': '2026-12-06T13:00:00+08:00'},
        {'id': 'unknown-2', 'updated_at': 'invalid'},
      ];
      expect(orderServicesByUpdate(services).map((service) => service['id']), [
        'new',
        'same',
        'legacy',
        'old',
        'unknown-1',
        'unknown-2',
      ]);
      expect(services.first['id'], 'unknown-1');
    },
  );
}
