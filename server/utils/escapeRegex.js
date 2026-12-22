/**
 * escapeRegex.js
 *
 * Escape a user-supplied string so it can be embedded safely inside a
 * regular expression — both `new RegExp(...)` on the server and MongoDB's
 * `$regex`.
 *
 * Without this, characters such as ( [ * + ? \ are read as regex syntax:
 * `new RegExp(query)` throws a SyntaxError and Mongo answers
 * "invalid regular expression", so any search containing them fails.
 */
function escapeRegex(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = escapeRegex;
