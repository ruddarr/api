import { withSentry } from './sentry'
import { buildDiscoveryList } from './build'
import { currentWindow, nextWindowAfter } from './cache'

import type { MediaType } from './types'

export default withSentry({
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url)
		const path = url.pathname.replace(/\/+$/, '')

		if (path === '/discover/movies') {
			return handleDiscoveryRequest(request, env, ctx, 'movies')
		}

		if (path === '/discover/series') {
			return handleDiscoveryRequest(request, env, ctx, 'series')
		}

		return Response.json({ message: 'Not Found' }, { status: 404 })
	},
})

async function handleDiscoveryRequest(request: Request, env: Env, ctx: ExecutionContext, type: MediaType): Promise<Response> {
	const url = new URL(request.url)
	const rawLanguage = url.searchParams.get('language') ?? 'en-US'
	const language = /^[a-z]{2,3}(-[a-zA-Z\d]{2,8})*$/.test(rawLanguage) ? rawLanguage : 'en-US'

	// Key the edge cache on the normalized language and the current window rather than the raw URL,
	// so a cached response can never be served past its window and locale variants share one entry.
	const cacheKey = new Request(`${url.origin}/discover/${type}?language=${encodeURIComponent(language)}&window=${encodeURIComponent(currentWindow())}`)

	const cache = caches.default
	const cached = await cache.match(cacheKey)

	if (cached) {
		return cached
	}

	const list = await buildDiscoveryList(env, type, language)

	if (! list) {
		return Response.json({ message: 'Failed to build list' }, { status: 503 })
	}

	const expires = nextWindowAfter(list.timestamp)

	const response = Response.json(list, {
		headers: {
			'Expires': expires.toUTCString(),
		},
	})

	ctx.waitUntil(cache.put(cacheKey, response.clone()))

	return response
}
