/**
 * DM copy.
 *
 * Pure string building, kept apart from delivery so the exact wording is
 * testable. Decision #13 governs the grammar; Decision #1 keeps every sentence
 * declarative — nothing here offers to make an introduction.
 */

/**
 * Builds the traveller's confirmation DM.
 *
 * @param {{city: string, startIso: string, endIso: string,
 *          typedCity: (string|undefined)}} trip typedCity is set only when the
 *     city was matched from something spelled differently.
 * @param {!Array<string>} names Deduplicated match list.
 * @param {boolean} clusterKnown False when the destination is missing from
 *     Metro Regions (Decision #7).
 * @param {string=} todayIsoOverride Injected by tests.
 * @return {string}
 */
function buildTripMessage_(trip, names, clusterKnown, todayIsoOverride) {
  var range = formatDateRange_(trip.startIso, trip.endIso, todayIsoOverride);
  var lines = ['🧳 You’re in ' + trip.city + ' ' + range + '.'];

  if (names && names.length) {
    // Decision #13: one merged list, names only, no cap and no ranking.
    var verb = names.length === 1 ? 'is' : 'are';
    lines.push(joinNames_(names) + ' ' + verb + ' also there.');
  } else {
    lines.push('No overlaps this time.');
  }

  if (!clusterKnown) {
    lines.push(buildUnknownCityNote_(trip.city));
  }
  if (trip.typedCity) lines.push(buildCorrectionNote_(trip.typedCity, trip.city));

  return lines.join(' ');
}

/**
 * Decision #7 — verbatim copy for a destination that is not in Metro Regions.
 * @param {string} city
 * @return {string}
 */
function buildUnknownCityNote_(city) {
  return city + ' isn’t in our metro list yet — I can’t check home-base ' +
    'matches, but I’ll still catch anyone else who’s logged ' + city + ' travel. ' +
    'Ask an admin to add it to Metro Regions.';
}

/**
 * Said whenever the app settled typed text onto a differently spelled city, so
 * a wrong guess is visible to the person who can spot it.
 * @param {string} typed
 * @param {string} city
 * @return {string}
 */
function buildCorrectionNote_(typed, city) {
  return '(You typed “' + typed + '” and I matched it to ' + city +
    '. If that’s the wrong place, let an admin know.)';
}

/**
 * Decision #12 — confirmation for /travel-home.
 * @param {string} city
 * @param {boolean} clusterKnown
 * @param {string=} typedCity Set only when the city was matched from something
 *     spelled differently.
 * @return {string}
 */
function buildOverrideMessage_(city, clusterKnown, typedCity) {
  var message = 'Got it — you’re now set as based in ' + city + ' for travel matching.';
  if (!clusterKnown) {
    message += ' Heads up: ' + city + ' isn’t in our metro list yet, so home-base ' +
      'matching won’t fire for you until an admin adds it to Metro Regions.';
  }
  if (typedCity) message += ' ' + buildCorrectionNote_(typedCity, city);
  return message;
}
