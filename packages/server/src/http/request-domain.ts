import type { FastifyRequest } from 'fastify';
import type { AppAt } from '@headless-lms/core/organizations';
import { webOrigin } from '@headless-lms/core/shared/network';
import type { Container } from '../app/container.js';

export function requestDomain(request: FastifyRequest): string | null {
  return webOrigin(request.headers.origin) ?? webOrigin(request.headers.referer);
}

const lookups = new WeakMap<FastifyRequest, Promise<AppAt | null>>();

export function requestApp(
  container: Pick<Container, 'apps' | 'requestContext'>,
  request: FastifyRequest,
): Promise<AppAt | null> {
  const known = lookups.get(request);
  if (known) {
    return known;
  }
  const domain = requestDomain(request);
  const lookup = domain
    ? container.apps.at(domain).then((at) => logged(container, at))
    : Promise.resolve(null);
  lookups.set(request, lookup);
  return lookup;
}

export function keepRequestApp(
  container: Pick<Container, 'requestContext'>,
  request: FastifyRequest,
  at: AppAt | null,
): void {
  lookups.set(request, Promise.resolve(logged(container, at)));
}

function logged(container: Pick<Container, 'requestContext'>, at: AppAt | null): AppAt | null {
  if (at) {
    container.requestContext.set({ appId: at.app.id });
  }
  return at;
}
