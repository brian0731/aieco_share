import 'package:aieco_share/lifebuoy_exchange_order.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'pending approvals precede other proposals and history, keeping order',
    () {
      final input = <Map<String, dynamic>>[
        {'id': 'old', 'state': 'completed'},
        {'id': 'outgoing', 'state': 'proposed', 'owner_id': 'other'},
        {'id': 'reserved', 'state': 'reserved'},
        {'id': 'incoming-1', 'state': 'proposed', 'owner_id': 'me'},
        {'id': 'incoming-2', 'state': 'proposed', 'owner_id': 'me'},
        {'id': 'cancelled', 'state': 'cancelled'},
      ];
      expect(orderExchanges(input, 'me').map((row) => row['id']), [
        'incoming-1',
        'incoming-2',
        'outgoing',
        'reserved',
        'old',
        'cancelled',
      ]);
      expect(input.first['id'], 'old');
    },
  );

  test(
    'completed exchanges use latest handoff time and retain pending priority',
    () {
      final rows = <Map<String, dynamic>>[
        {'id': 'missing', 'state': 'completed'},
        {
          'id': 'older',
          'state': 'completed',
          'completed_at': '2026-12-01T12:00:00Z',
        },
        {
          'id': 'newer',
          'state': 'completed',
          'completed_at': '2026-12-02T12:00:00Z',
        },
        {'id': 'pending', 'state': 'proposed', 'owner_id': 'me'},
        {'id': 'invalid', 'state': 'completed', 'completed_at': 'invalid'},
        {
          'id': 'equal',
          'state': 'completed',
          'completed_at': '2026-12-02T20:00:00+08:00',
        },
      ];
      expect(orderExchanges(rows, 'me').map((row) => row['id']), [
        'pending',
        'newer',
        'equal',
        'older',
        'missing',
        'invalid',
      ]);
      expect(
        exchangeHongKongTime('2026-12-02T18:30:00Z'),
        DateTime.utc(2026, 12, 3, 2, 30),
      );
      expect(exchangeHongKongTime(null), isNull);
      expect(exchangeHongKongTime('invalid'), isNull);
      expect(
        exchangeHongKongTime('2026-12-02 18:30:00.123456'),
        DateTime.utc(2026, 12, 3, 2, 30, 0, 123, 456),
      );
      expect(
        exchangeHongKongTime('2026-12-03T02:30:00+08:00'),
        DateTime.utc(2026, 12, 3, 2, 30),
      );
      expect(
        legacyHongKongClock('2026-12-06T18:05:07.377Z'),
        DateTime.utc(2026, 12, 6, 18, 5, 7, 377),
      );
      expect(
        legacyHongKongClock('2026-12-06 18:05:07'),
        DateTime.utc(2026, 12, 6, 18, 5, 7),
      );
      expect(legacyHongKongClock('invalid'), isNull);
    },
  );
}
