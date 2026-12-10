import { withSentry } from './sentry'
import { buildDiscoveryList, discoveryKey } from './build'
import { currentWindow, isRecentWindow, nextWindowAfter } from './cache'

import type { MediaType, DiscoveryList } from './types'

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

		if (path === '/health') {
			return handleHealthRequest(env)
		}

		return Response.json({ message: 'Not Found' }, { status: 404 })
	},

	async scheduled(controller, env): Promise<void> {
		await Promise.all([
			buildDiscoveryList(env, 'movies', 'en-US'),
			buildDiscoveryList(env, 'series', 'en-US'),
		])
	},
})

async function handleHealthRequest(env: Env): Promise<Response> {
	const [movies, series] = await Promise.all([
		env.STORE.get<DiscoveryList>(discoveryKey('movies', 'en-US'), 'json'),
		env.STORE.get<DiscoveryList>(discoveryKey('series', 'en-US'), 'json'),
	])

	const checks = {
		movies: listHealth(movies),
		series: listHealth(series),
	}

	const healthy = checks.movies.healthy && checks.series.healthy

	return Response.json({ status: healthy ? 'ok' : 'stale', ...checks }, {
		status: healthy ? 200 : 503,
		headers: {
			'Cache-Control': 'no-store',
		},
	})
}

function listHealth(list: DiscoveryList | null) {
	return {
		healthy: !! list && list.popular.length > 0 && isRecentWindow(list.timestamp),
		timestamp: list?.timestamp ?? null,
		items: list?.popular.length ?? 0,
	}
}

async function handleDiscoveryRequest(request: Request, env: Env, ctx: ExecutionContext, type: MediaType): Promise<Response> {
	const url = new URL(request.url)
	const rawLanguage = url.searchParams.get('language') ?? 'en-US'
	const language = /^[a-z]{2,3}(-[a-zA-Z\d]{2,8})*$/.test(rawLanguage) ? rawLanguage : 'en-US'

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
