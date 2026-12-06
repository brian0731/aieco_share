/// Prioritises support offers and keeps unavailable posts below active listings.
List<T> orderHelpPosts<T extends Map<String, dynamic>>(
  Iterable<T> posts,
  String? memberId,
) {
  bool flag(Object? value) => value == true || value == 1;
  int priority(T post) {
    if (flag(post['withdrawn'])) return 4;
    if (flag(post['matched'])) return 3;
    final own = memberId != null && post['author_id'] == memberId;
    if (!own && post['kind'] == 'offer') return 0;
    if (!own && post['kind'] == 'request') return 1;
    return 2;
  }

  final entries = posts.indexed.toList();
  entries.sort((a, b) {
    final byPriority = priority(a.$2).compareTo(priority(b.$2));
    if (byPriority != 0) return byPriority;
    final first = DateTime.tryParse(a.$2['created_at']?.toString() ?? '');
    final second = DateTime.tryParse(b.$2['created_at']?.toString() ?? '');
    if (first != null && second != null) {
      final byDate = second.compareTo(first);
      if (byDate != 0) return byDate;
    }
    if (first != null && second == null) return -1;
    if (first == null && second != null) return 1;
    return a.$1.compareTo(b.$1);
  });
  return [for (final entry in entries) entry.$2];
}
