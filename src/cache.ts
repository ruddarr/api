const WINDOW_HOURS = 6

export function currentWindow(): string {
	const now = new Date()
	now.setUTCMinutes(0, 0, 0)
	now.setUTCHours(Math.floor(now.getUTCHours() / WINDOW_HOURS) * WINDOW_HOURS)

	return now.toISOString()
}

export function isRecentWindow(timestamp: string): boolean {
	const previous = new Date(currentWindow())
	previous.setUTCHours(previous.getUTCHours() - WINDOW_HOURS)

	return new Date(timestamp) >= previous
}

export function nextWindowAfter(timestamp: string): Date {
	const date = new Date(timestamp)
	date.setUTCHours(date.getUTCHours() + WINDOW_HOURS)

	return date
}
