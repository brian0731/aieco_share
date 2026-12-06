import 'package:aieco_share/lifebuoy_post_order.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'newest available support offers appear first and matched posts last',
    () {
      final rows = <Map<String, dynamic>>[
        {
          'id': 'matched',
          'kind': 'offer',
          'matched': 1,
          'created_at': '2026-12-06T04:00:00Z',
        },
        {
          'id': 'old-offer',
          'kind': 'offer',
          'author_id': 'a',
          'created_at': '2026-12-04T04:00:00Z',
        },
        {
          'id': 'request',
          'kind': 'request',
          'author_id': 'a',
          'created_at': '2026-12-07T04:00:00Z',
        },
        {
          'id': 'new-offer',
          'kind': 'offer',
          'author_id': 'b',
          'created_at': '2026-12-05T04:00:00Z',
        },
        {
          'id': 'own',
          'kind': 'offer',
          'author_id': 'me',
          'created_at': '2026-12-08T04:00:00Z',
        },
        {'id': 'withdrawn', 'kind': 'offer', 'withdrawn': true},
      ];
      expect(orderHelpPosts(rows, 'me').map((row) => row['id']), [
        'new-offer',
        'old-offer',
        'request',
        'own',
        'matched',
        'withdrawn',
      ]);
    },
  );

  test(
    'older API responses without timestamps retain their original order',
    () {
      final rows = <Map<String, dynamic>>[
        {'id': 'first', 'kind': 'offer'},
        {'id': 'second', 'kind': 'offer'},
      ];
      expect(orderHelpPosts(rows, null).map((row) => row['id']), [
        'first',
        'second',
      ]);
    },
  );
}
