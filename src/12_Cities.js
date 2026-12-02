/**
 * City resolution — turning what someone typed into a city the app knows.
 *
 * The forms offer a dropdown of the cities on Metro Regions, so most entries
 * arrive already exact. The free-text box remains for everywhere else, and for
 * that the app forgives the usual slips: "New York" for "New York City",
 * "Austin, TX", "San Fransisco".
 *
 * Nothing in this file touches Apps Script services, so it is unit-tested
 * directly.
 */

/**
 * A looser key than normalizeKey_: also drops punctuation, so "St. Louis" and
 * "St Louis" are one key.
 * @param {*} value
 * @return {string}
 */
function cityKey_(value) {
  return normalizeKey_(value)
    .replace(/[.'’`]/g, '')
    .replace(/[-–—/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The keys worth trying for a typed city: the whole text, then the part before
 * the first comma ("Austin, TX" -> "austin"), then the text without a trailing
 * state or country code ("Austin TX" -> "austin").
 * @param {string} typed
 * @return {!Array<string>}
 */
function cityForms_(typed) {
  var text = cleanText_(typed);
  var forms = [];
  var whole = cityKey_(text.replace(/,/g, ' '));
  if (whole) forms.push(whole);
  var commaAt = text.indexOf(',');
  if (commaAt > 0) {
    var head = cityKey_(text.slice(0, commaAt));
    if (head && forms.indexOf(head) === -1) forms.push(head);
  }
  // "Austin TX", "London UK": a trailing two- or three-letter word is far more
  // often a state or country code than part of the city's name.
  var trimmed = whole.replace(/ [a-z]{2,3}$/, '');
  if (trimmed && trimmed !== whole && forms.indexOf(trimmed) === -1) forms.push(trimmed);
  return forms;
}

/**
 * Edit distance counting a swap of two adjacent letters as one edit.
 * @param {string} a
 * @param {string} b
 * @return {number}
 */
function editDistance_(a, b) {
  var rows = [];
  var i;
  var j;
  for (i = 0; i <= a.length; i++) {
    rows.push([i]);
  }
  for (j = 1; j <= b.length; j++) rows[0][j] = j;

  for (i = 1; i <= a.length; i++) {
    for (j = 1; j <= b.length; j++) {
      var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      var best = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) &&
          a.charAt(i - 2) === b.charAt(j - 1)) {
        best = Math.min(best, rows[i - 2][j - 2] + 1);
      }
      rows[i][j] = best;
    }
  }
  return rows[a.length][b.length];
}

/**
 * Matches typed text against a list of known city names.
 *
 * Tried in order, stopping at the first that gives exactly one answer:
 *   1. the same name, ignoring case, accents, spacing and punctuation
 *   2. the same name once a ", TX" or " TX" suffix is dropped
 *   3. the typed text is the start of exactly one known name
 *      ("New York" -> "New York City")
 *   4. a near-miss spelling of exactly one known name ("San Fransisco")
 *
 * Steps 3 and 4 only run when options.loose is true. Anything ambiguous is left
 * alone: a wrong guess is worse than no guess.
 *
 * @param {string} typed
 * @param {!Array<string>} knownCities Display names.
 * @param {{loose: (boolean|undefined)}=} options
 * @return {{city: string, matched: boolean, corrected: boolean}}
 *     city is the known spelling when matched, otherwise the cleaned typed
 *     text. corrected is true when the match was anything but step 1.
 */
function resolveCity_(typed, knownCities, options) {
  var text = cleanText_(typed);
  var none = { city: text, matched: false, corrected: false };
  var forms = cityForms_(text);
  if (!forms.length) return none;

  var known = [];
  var byKey = {};
  (knownCities || []).forEach(function (name) {
    var display = cleanText_(name);
    var key = cityKey_(display);
    if (!key || byKey[key]) return;
    byKey[key] = display;
    known.push({ key: key, display: display });
  });
  if (!known.length) return none;

  var f;
  for (f = 0; f < forms.length; f++) {
    if (byKey[forms[f]]) {
      return { city: byKey[forms[f]], matched: true, corrected: f > 0 };
    }
  }

  if (!options || !options.loose) return none;

  for (f = 0; f < forms.length; f++) {
    var form = forms[f];
    if (form.length < CONFIG.CITY_MATCH.MIN_PREFIX_LENGTH) continue;
    var starts = known.filter(function (entry) {
      return entry.key.indexOf(form + ' ') === 0;
    });
    if (starts.length === 1) {
      return { city: starts[0].display, matched: true, corrected: true };
    }
  }

  for (f = 0; f < forms.length; f++) {
    var near = nearestCity_(forms[f], known);
    if (near) return { city: near, matched: true, corrected: true };
  }

  return none;
}

/**
 * The single known city within typo distance of a key, or '' when there is
 * none or more than one equally close.
 * @param {string} key
 * @param {!Array<{key: string, display: string}>} known
 * @return {string}
 */
function nearestCity_(key, known) {
  var M = CONFIG.CITY_MATCH;
  if (key.length < M.MIN_FUZZY_LENGTH) return '';
  var allowed = key.length >= M.TWO_EDIT_LENGTH ? 2 : 1;

  var bestDistance = allowed + 1;
  var best = [];
  known.forEach(function (entry) {
    // Typos rarely change the first letter, and requiring it to match stops
    // most real-but-different cities from being pulled onto a known one.
    if (entry.key.charAt(0) !== key.charAt(0)) return;
    if (Math.abs(entry.key.length - key.length) > allowed) return;
    var distance = editDistance_(key, entry.key);
    if (distance > allowed) return;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = [entry.display];
    } else if (distance === bestDistance) {
      best.push(entry.display);
    }
  });
  return best.length === 1 ? best[0] : '';
}

/**
 * Resolves a submitted city: first against Metro Regions (forgiving), then
 * against cities other travellers have already logged (exact names only, so
 * two different real places are never merged on a guess).
 *
 * @param {string} typed
 * @param {!Array<string>} metroCities
 * @param {!Array<string>=} loggedCities
 * @return {{city: string, typed: string, corrected: boolean}}
 */
function resolveSubmittedCity_(typed, metroCities, loggedCities) {
  var text = cleanText_(typed);
  var result = resolveCity_(text, metroCities, { loose: true });
  if (!result.matched && loggedCities && loggedCities.length) {
    result = resolveCity_(text, loggedCities, { loose: false });
  }
  return {
    city: result.city,
    typed: text,
    // Only worth mentioning when the stored name reads differently from what
    // was typed, not when it merely differs in capitals or accents.
    corrected: result.matched && result.corrected &&
      cityKey_(result.city) !== cityKey_(text)
  };
}
