import test from 'node:test';
import assert from 'node:assert/strict';
import { withWhiteList, whiteListText } from '../owner-line.js';

test('9.12: the main menu gets the white list lines and keeps every other line', () => {
  const ini = 'type=menu\nhash_extension=yes\ndigits=2\nwhite_list=no\n';
  assert.equal(withWhiteList(ini), 'type=menu\nhash_extension=yes\ndigits=2\nwhite_list=yes\nwhite_list_error_goto=hangup\n');
  assert.equal(withWhiteList(withWhiteList(ini)), withWhiteList(ini));
  assert.equal(withWhiteList(withWhiteList(ini), false), 'type=menu\nhash_extension=yes\ndigits=2\n');
  assert.equal(whiteListText('0556738176'), '0556738176\n972556738176\n');
});
