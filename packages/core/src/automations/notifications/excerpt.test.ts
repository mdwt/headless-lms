import { describe, expect, it } from 'vitest';
import { notificationExcerpt } from './excerpt.js';

describe('notificationExcerpt', () => {
  it('writes each mention as the name and puts the text on one line', () => {
    expect(
      notificationExcerpt('comment', 'Thanks <@ou_sarah>,\n\n  see <@ou_gone> too', {
        ou_sarah: 'Sarah Lee',
      }),
    ).toBe('Thanks @Sarah Lee, see @A member too');
  });

  it('cuts a comment at 280 characters and a message at 140', () => {
    const body = 'a'.repeat(400);
    expect(notificationExcerpt('comment', body, {})).toHaveLength(280);
    expect(notificationExcerpt('message', body, {})).toHaveLength(140);
  });

  it('names a message of only a photo as a photo', () => {
    expect(notificationExcerpt('message', '', {})).toBe('a photo');
    expect(notificationExcerpt('comment', '', {})).toBe('');
  });

  it('gives no excerpt for any other item', () => {
    expect(notificationExcerpt('post', 'Hello', {})).toBeNull();
    expect(notificationExcerpt('comment', null, {})).toBeNull();
  });
});
