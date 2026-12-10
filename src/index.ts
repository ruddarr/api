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
			return handleHealthRequest(request, env, ctx)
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

async function handleHealthRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const cacheKey = new Request(`${new URL(request.url).origin}/health`)

	const cache = caches.default
	const cached = await cache.match(cacheKey)

	const checks = cached
		? await cached.json<HealthChecks>()
		: await checkHealth(env)

	if (! cached) {
		ctx.waitUntil(cache.put(cacheKey, Response.json(checks, {
			headers: {
				'Cache-Control': 'public, max-age=60',
			},
		})))
	}

	const healthy = checks.movies.healthy && checks.series.healthy

	return Response.json({ status: healthy ? 'ok' : 'stale', ...checks }, {
		status: healthy ? 200 : 503,
		headers: {
			'Cache-Control': 'no-store',
		},
	})
}

interface ListHealth {
	healthy: boolean
	timestamp: string | null
	items: number
}

interface HealthChecks {
	movies: ListHealth
	series: ListHealth
}

async function checkHealth(env: Env): Promise<HealthChecks> {
	const [movies, series] = await Promise.all([
		env.STORE.get<DiscoveryList>(discoveryKey('movies', 'en-US'), 'json'),
		env.STORE.get<DiscoveryList>(discoveryKey('series', 'en-US'), 'json'),
	])

	return {
		movies: listHealth(movies),
		series: listHealth(series),
	}
}

function listHealth(list: DiscoveryList | null): ListHealth {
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
