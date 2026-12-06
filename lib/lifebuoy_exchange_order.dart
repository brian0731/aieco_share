/// Puts actionable proposals first and orders completed exchanges by handoff time.
List<T> orderExchanges<T extends Map<String, dynamic>>(
  Iterable<T> exchanges,
  String? memberId,
) {
  int priority(T row) {
    if (row['state'] == 'proposed') return row['owner_id'] == memberId ? 0 : 1;
    if (row['state'] == 'reserved') return 2;
    if (row['state'] == 'completed') return 3;
    return 4;
  }

  final groups = List.generate(5, (_) => <T>[]);
  for (final exchange in exchanges) {
    groups[priority(exchange)].add(exchange);
  }
  final completed = groups[3].indexed.toList();
  completed.sort((a, b) {
    final first = DateTime.tryParse(
      a.$2['completed_at']?.toString() ?? '',
    )?.toUtc();
    final second = DateTime.tryParse(
      b.$2['completed_at']?.toString() ?? '',
    )?.toUtc();
    if (first == null && second != null) return 1;
    if (first != null && second == null) return -1;
    final byTime = first == null ? 0 : second!.compareTo(first);
    return byTime != 0 ? byTime : a.$1.compareTo(b.$1);
  });
  groups[3] = [for (final entry in completed) entry.$2];
  return [for (final group in groups) ...group];
}

/// UTC offset used by Hong Kong year round; display independently of device timezone.
DateTime? exchangeHongKongTime(Object? value) {
  final raw = value?.toString().trim() ?? '';
  // MySQL DATETIME values without a suffix are UTC in the API contract.
  final normalized =
      RegExp(
        r'^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$',
      ).hasMatch(raw)
      ? '${raw.replaceFirst(' ', 'T')}Z'
      : raw;
  final time = DateTime.tryParse(normalized);
  return time?.toUtc().add(const Duration(hours: 8));
}

/// Older listing and ledger DATETIME fields store Hong Kong wall-clock values,
/// although the server serializes them with a UTC suffix.
DateTime? legacyHongKongClock(Object? value) {
  final raw = value?.toString().trim() ?? '';
  final match = RegExp(
    r'^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?)(?:Z|[+-]\d{2}:?\d{2})?$',
    caseSensitive: false,
  ).firstMatch(raw);
  if (match == null) return null;
  return DateTime.tryParse('${match.group(1)}T${match.group(2)}Z');
}
