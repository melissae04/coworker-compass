/**
 * Block Kit modal definitions.
 *
 * Decision #16 — dates are collected with Slack's native date pickers rather
 * than free text, which removes malformed-date input as a failure mode
 * entirely. The only remaining date error is an end date before a start date,
 * which is validated on submission.
 */

/**
 * The city inputs shared by both forms.
 *
 * With a city list, that is a dropdown (Slack filters it as you type) plus an
 * optional text box for anywhere not on the list. Without one — the list could
 * not be read, or is too long for Slack — it is the single text box the forms
 * started with, so a problem with the list never blocks logging a trip.
 *
 * @param {!Array<string>|undefined} cities Display names, already sorted.
 * @param {{label: string, placeholder: string, initialCity: (string|undefined)}} copy
 * @return {!Array<!Object>} One or two input blocks.
 */
function buildCityBlocks_(cities, copy) {
  var M = CONFIG.MODAL;
  var usable = (cities || []).filter(function (city) {
    return !!city && city.length <= 75;
  });
  var pickerOn = CONFIG.CITY_PICKER.ENABLED && usable.length > 0 &&
    usable.length <= CONFIG.CITY_PICKER.MAX_OPTIONS;

  if (!pickerOn) {
    var textElement = {
      type: 'plain_text_input',
      action_id: M.ACTION_CITY,
      placeholder: { type: 'plain_text', text: copy.placeholder },
      max_length: 80
    };
    if (copy.initialCity) textElement.initial_value = copy.initialCity;
    return [{
      type: 'input',
      block_id: M.BLOCK_CITY,
      label: { type: 'plain_text', text: copy.label },
      element: textElement
    }];
  }

  var options = usable.map(function (city) {
    return { text: { type: 'plain_text', text: city }, value: city };
  });
  var select = {
    type: 'static_select',
    action_id: M.ACTION_CITY,
    placeholder: { type: 'plain_text', text: 'Pick a city' },
    options: options
  };
  var other = {
    type: 'plain_text_input',
    action_id: M.ACTION_CITY_OTHER,
    placeholder: { type: 'plain_text', text: 'Lisbon' },
    max_length: 80
  };

  if (copy.initialCity) {
    var initialKey = normalizeKey_(copy.initialCity);
    var preset = options.filter(function (option) {
      return normalizeKey_(option.value) === initialKey;
    })[0];
    if (preset) select.initial_option = preset;
    else other.initial_value = copy.initialCity;
  }

  return [
    {
      type: 'input',
      block_id: M.BLOCK_CITY,
      optional: true,
      label: { type: 'plain_text', text: copy.label },
      element: select
    },
    {
      type: 'input',
      block_id: M.BLOCK_CITY_OTHER,
      optional: true,
      label: { type: 'plain_text', text: 'Not on the list? Type it here' },
      hint: { type: 'plain_text', text: 'If you fill this in, it is used instead of the list.' },
      element: other
    }
  ];
}

/**
 * Reads the city out of a submitted form: the typed box when it is filled in,
 * otherwise the dropdown choice. Also reads the older single text box.
 * @param {!Object} view
 * @return {string}
 */
function readCityValue_(view) {
  var M = CONFIG.MODAL;
  var typed = cleanText_(readViewValue_(view, M.BLOCK_CITY_OTHER, M.ACTION_CITY_OTHER).value);
  if (typed) return typed;
  var main = readViewValue_(view, M.BLOCK_CITY, M.ACTION_CITY);
  if (main.selected_option && main.selected_option.value) {
    return cleanText_(main.selected_option.value);
  }
  return cleanText_(main.value);
}

/**
 * The /travel modal: destination city, start date, end date, optional notes.
 * @param {string=} initialDateIso Defaults to today.
 * @param {!Array<string>=} cities City list for the dropdown.
 * @return {!Object} A Slack view payload.
 */
function buildTripModal_(initialDateIso, cities) {
  var today = initialDateIso || todayIso_();
  var M = CONFIG.MODAL;

  return {
    type: 'modal',
    callback_id: M.TRIP_CALLBACK_ID,
    title: { type: 'plain_text', text: 'Log a trip' },
    submit: { type: 'plain_text', text: 'Log it' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      {
        type: 'context',
        elements: [{
          type: 'mrkdwn',
          text: 'You’ll get a DM listing anyone based in or travelling to the same place.'
        }]
      },
    ].concat(buildCityBlocks_(cities, {
      label: 'Destination city',
      placeholder: 'Los Angeles'
    })).concat([
      {
        type: 'input',
        block_id: M.BLOCK_START,
        label: { type: 'plain_text', text: 'Start date' },
        element: {
          type: 'datepicker',
          action_id: M.ACTION_START,
          initial_date: today
        }
      },
      {
        type: 'input',
        block_id: M.BLOCK_END,
        label: { type: 'plain_text', text: 'End date' },
        element: {
          type: 'datepicker',
          action_id: M.ACTION_END,
          initial_date: today
        }
      },
      {
        type: 'input',
        block_id: M.BLOCK_NOTES,
        optional: true,
        label: { type: 'plain_text', text: 'Notes' },
        element: {
          type: 'plain_text_input',
          action_id: M.ACTION_NOTES,
          max_length: 200
        }
      }
    ])
  };
}

/**
 * The /travel-home modal: just the city (Decision #12).
 * @param {string=} currentCity Pre-filled when an override already exists.
 * @param {!Array<string>=} cities City list for the dropdown.
 * @return {!Object} A Slack view payload.
 */
function buildHomeModal_(currentCity, cities) {
  var M = CONFIG.MODAL;

  return {
    type: 'modal',
    callback_id: M.HOME_CALLBACK_ID,
    title: { type: 'plain_text', text: 'Set your home base' },
    submit: { type: 'plain_text', text: 'Save' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      {
        type: 'context',
        elements: [{
          type: 'mrkdwn',
          text: 'Used for travel matching only. Your public bio is untouched.'
        }]
      }
    ].concat(buildCityBlocks_(cities, {
      label: 'City',
      placeholder: 'San Diego',
      initialCity: currentCity
    }))
  };
}

/**
 * Shown in place of a form once it has been accepted.
 * @param {string} title Modal title, 24 characters at most.
 * @param {string} summary First line, mrkdwn.
 * @return {!Object} A Slack view payload.
 */
function buildConfirmationModal_(title, summary) {
  return {
    type: 'modal',
    title: { type: 'plain_text', text: title },
    close: { type: 'plain_text', text: 'Done' },
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: summary + '\n\nCowork Compass will message you within a minute. ' +
            'Look under *Apps* in your Slack sidebar.'
        }
      }
    ]
  };
}

/**
 * Reads a value out of a view_submission's state object.
 * @param {!Object} view
 * @param {string} blockId
 * @param {string} actionId
 * @return {!Object} The raw element state, or {} when absent.
 */
function readViewValue_(view, blockId, actionId) {
  var values = (view && view.state && view.state.values) || {};
  var block = values[blockId] || {};
  return block[actionId] || {};
}
