import 'server-only';

import { compact } from 'lodash';
import { getScrapeBadgerClient } from '../client';
import type { ScrapeBadgerClient } from '../fixtures';
import { parseScrapeBadgerResponse, toScrapeBadgerError } from '../parse';
import { scrapeBadgerRetweetersSchema } from '../schemas';
import { User } from 'scrapebadger';

const DEFAULT_MAX_API_CALLS = 10;
const DEFAULT_MAX_USERS = 500;

const fetchRetweeterPage = async (
  client: ScrapeBadgerClient,
  tweetId: string,
  options: { cursor?: string; count?: number }
) => {
  const response = await client.twitter.tweets
    .getRetweeters(tweetId, options)
    .catch((error: unknown) => {
      throw toScrapeBadgerError(error, 'retweeters');
    });

  const { data, dropped } = dropRetweetersWithoutUsername(response.data);
  if (dropped > 0) {
    console.info(
      `[ScrapeBadger] Skipped ${dropped} retweeters without a username for tweet ${tweetId}`
    );
  }

  parseScrapeBadgerResponse(
    scrapeBadgerRetweetersSchema,
    { data: compact(data), next_cursor: response.nextCursor },
    'retweeters'
  );

  return dropped > 0 ? { ...response, data } : response;
};

const dropRetweetersWithoutUsername = <T>(data: T[] | null | undefined) => {
  if (!Array.isArray(data)) {
    return { data, dropped: 0 };
  }

  const kept = data.filter(
    (entry) =>
      entry == null || (entry as { username?: unknown }).username != null
  );

  return { data: kept, dropped: data.length - kept.length };
};

export const getRetweeters = async ({
  tweetId,
  cursor
}: {
  tweetId: string;
  cursor?: string;
}) => {
  return await fetchRetweeterPage(getScrapeBadgerClient(), tweetId, {
    cursor
  });
};

export const getRetweetersUntil = async ({
  tweetId,
  cursor: startCursor,
  maxApiCalls = DEFAULT_MAX_API_CALLS
}: {
  tweetId: string;
  cursor?: string;
  maxApiCalls?: number;
}): Promise<{ users: User[]; nextCursor?: string; hasMore: boolean }> => {
  const client = getScrapeBadgerClient();
  const users: User[] = [];
  let cursor: string | undefined = startCursor;
  let hasMore = true;
  let apiCallCount = 0;

  console.info(
    `Fetching retweeters for tweet ${tweetId} with maxApiCalls=${maxApiCalls}`
  );

  while (hasMore && apiCallCount < maxApiCalls) {
    console.info(
      `Fetching retweeters batch ${apiCallCount + 1}, current user count=${users.length}`
    );
    const response = await fetchRetweeterPage(client, tweetId, {
      cursor,
      count: 20
    });
    apiCallCount++;

    users.push(...(response.data || []));

    hasMore = response.hasMore || false;
    cursor = response.nextCursor;

    console.info(
      `Fetched ${users.length} retweeters so far (${apiCallCount} API calls), hasMore=${hasMore}`
    );
    if (!hasMore || !cursor) {
      console.info('No more retweeters to fetch, exiting loop');
      break;
    }
  }

  console.info(
    `Finished fetching retweeters, total count=${users.length}, API calls=${apiCallCount}`
  );
  return {
    users,
    nextCursor: cursor,
    hasMore
  };
};

export const getRetweetersUntilUser = async ({
  tweetId,
  stopAtUserId,
  cursor: startCursor,
  maxUsers = DEFAULT_MAX_USERS
}: {
  tweetId: string;
  stopAtUserId?: string;
  cursor?: string;
  maxUsers?: number;
}): Promise<{ users: User[]; nextCursor?: string; hasMore: boolean }> => {
  const client = getScrapeBadgerClient();
  const users: User[] = [];
  let cursor: string | undefined = startCursor;
  let hasMore = true;
  let foundStopUser = false;
  let batchIndex = 0;

  console.info(
    `Fetching retweeters for tweet ${tweetId} until user ${stopAtUserId ?? 'none'}`
  );

  while (hasMore && users.length < maxUsers && !foundStopUser) {
    console.info(
      `Fetching retweeters batch ${batchIndex + 1}, current count=${users.length}`
    );
    const response = await fetchRetweeterPage(client, tweetId, {
      cursor
    });
    batchIndex++;

    const batch = response.data || [];
    console.info(
      `Fetched retweeters batch ${batchIndex}, found=${batch.length}`
    );

    if (stopAtUserId) {
      const stopIndex = batch.findIndex(
        (user: User) => user.id === stopAtUserId
      );
      if (stopIndex !== -1) {
        users.push(...batch.slice(0, stopIndex));
        foundStopUser = true;
        console.info(
          `Found stop user ${stopAtUserId} at index ${stopIndex}, collected ${users.length} new users`
        );
        break;
      }
    }

    users.push(...batch);

    hasMore = response.hasMore || false;
    cursor = response.nextCursor;

    console.info(
      `Fetched ${users.length} retweeters so far, hasMore=${hasMore}`
    );
    if (!hasMore || !cursor) {
      console.info('No more retweeters to fetch, exiting loop');
      break;
    }

    if (users.length >= maxUsers) {
      users.splice(maxUsers);
      break;
    }
  }

  console.info(
    `Finished fetching retweeters, total count=${users.length}, foundStopUser=${foundStopUser}`
  );
  return {
    users: compact(users),
    nextCursor: foundStopUser ? undefined : cursor,
    hasMore: hasMore && !foundStopUser
  };
};

export const getAllRetweeters = async ({
  tweetId
}: {
  tweetId: string;
}): Promise<User[]> => {
  const client = getScrapeBadgerClient();
  const users: User[] = [];
  let cursor: string | undefined;
  let hasMore = true;
  let batchIndex = 0;

  console.info(`[getAllRetweeters] Starting fetch for tweet ${tweetId}`);

  while (hasMore) {
    const response = await fetchRetweeterPage(client, tweetId, {
      cursor
    });
    batchIndex++;

    const batch = response.data || [];
    users.push(...batch);

    console.info(
      `[getAllRetweeters] Batch ${batchIndex}: fetched ${batch.length} users (total: ${users.length})`
    );

    hasMore = response.hasMore || false;
    cursor = response.nextCursor;

    if (!hasMore || !cursor) {
      console.info('[getAllRetweeters] No more retweeters to fetch');
      break;
    }
  }

  console.info(
    `[getAllRetweeters] Completed: ${users.length} total retweeters for tweet ${tweetId}`
  );

  return compact(users);
};
