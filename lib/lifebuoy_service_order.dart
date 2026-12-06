/// Orders services by their last update, preserving the server order for ties.
List<T> orderServicesByUpdate<T extends Map<String, dynamic>>(
  Iterable<T> services,
) {
  final entries = services.indexed.toList();
  entries.sort((a, b) {
    DateTime? updated(T row) => DateTime.tryParse(
      (row['updated_at'] ?? row['completed_at'])?.toString() ?? '',
    );
    final first = updated(a.$2);
    final second = updated(b.$2);
    if (first == null && second != null) return 1;
    if (first != null && second == null) return -1;
    final timeOrder = first == null ? 0 : second!.compareTo(first);
    return timeOrder != 0 ? timeOrder : a.$1.compareTo(b.$1);
  });
  return [for (final entry in entries) entry.$2];
}
