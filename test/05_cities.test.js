'use strict';

const { loadApp } = require('./harness');
const fixtures = require('./fixtures');

const MELISSA = {
  ok: true,
  user: {
    id: 'U_MEL',
    profile: { email: 'melissa@evolution.team', real_name: 'Melissa Eisler', display_name: 'melissa' }
  }
};

const METRO_CITIES = fixtures.METRO_ROWS.slice(1).map((row) => row[0]);

function bootstrap(sheetOverrides) {
  return loadApp({
    sheetData: Object.assign({
      Directory: fixtures.DIRECTORY_ROWS.map((row) => row.slice()),
      'Metro Regions': fixtures.METRO_ROWS.map((row) => row.slice()),
      'Travel Log': fixtures.TRAVEL_LOG_ROWS.map((row) => row.slice())
    }, sheetOverrides || {}),
    slackResponses: {
      'users.info': MELISSA,
      'views.open': { ok: true },
      'chat.postMessage': { ok: true }
    }
  });
}

function slackRequest(fields) {
  return { parameter: Object.assign({ k: 'shared-key' }, fields), postData: { contents: '' } };
}

function openForm(app, command) {
  app.doPost(slackRequest({ command: command, trigger_id: 'T1', token: 'verify-token' }));
  const calls = app._recorder.slackCalls;
  return JSON.parse(calls[calls.length - 1].params.payload).view;
}

function blockById(view, blockId) {
  return view.blocks.filter((block) => block.block_id === blockId)[0];
}

/** A trip submission from the new form: a dropdown choice, typed text, or both. */
function tripSubmission(city) {
  const values = {
    block_city: { action_city: { type: 'static_select', selected_option: null } },
    block_city_other: { action_city_other: { type: 'plain_text_input', value: null } },
    block_start: { action_start: { selected_date: '2026-12-01' } },
    block_end: { action_end: { selected_date: '2026-12-03' } },
    block_notes: { action_notes: { value: '' } }
  };
  if (city.picked) {
    values.block_city.action_city.selected_option = {
      text: { type: 'plain_text', text: city.picked }, value: city.picked
    };
  }
  if (city.typed !== undefined) values.block_city_other.action_city_other.value = city.typed;
  return {
    type: 'view_submission',
    token: 'verify-token',
    user: { id: 'U_MEL' },
    view: { callback_id: 'cowork_compass_trip', state: { values: values } }
  };
}

function submitTrip(app, city) {
  const response = app.doPost(slackRequest({
    payload: JSON.stringify(tripSubmission(city)), token: 'verify-token'
  }));
  app.processJobQueue();
  return JSON.parse(response.getContent());
}

function lastDm(app) {
  const posts = app._recorder.slackCalls.filter((call) => call.url.indexOf('chat.postMessage') !== -1);
  return JSON.parse(posts[posts.length - 1].params.payload).text;
}

function lastTripRow(app) {
  const rows = app._recorder.sheets['Travel Log']._grid.filter((row) => row[0] === 'Melissa Eisler');
  return rows[rows.length - 1];
}

describe('city matching', () => {
  const app = bootstrap();
  const loose = (typed) => app.resolveCity_(typed, METRO_CITIES, { loose: true });

  it('matches the same name whatever the case, accents, spacing or punctuation', () => {
    assert.strictEqual(loose('  new   york  CITY ').city, 'New York City');
    assert.strictEqual(loose('san sebastian').city, 'San Sebastián');
    assert.strictEqual(loose('Los Angeles').corrected, false);
  });

  it('completes a name that is the start of exactly one known city', () => {
    const result = loose('New York');
    assert.strictEqual(result.city, 'New York City');
    assert.strictEqual(result.corrected, true);
  });

  it('leaves an ambiguous start alone', () => {
    assert.strictEqual(loose('San').matched, false);
    assert.strictEqual(loose('Santa').matched, false);
  });

  it('prefers an exact name over a longer one that starts the same', () => {
    assert.strictEqual(loose('San Francisco').city, 'San Francisco');
  });

  it('drops a trailing state or country', () => {
    assert.strictEqual(loose('Austin, TX').city, 'Austin');
    assert.strictEqual(loose('Paris, France').city, 'Paris');
    assert.strictEqual(loose('Austin TX').city, 'Austin');
    assert.strictEqual(loose('London UK').city, 'London');
  });

  it('fixes a near-miss spelling', () => {
    assert.strictEqual(loose('San Fransisco').city, 'San Francisco');
    assert.strictEqual(loose('Los Angelas').city, 'Los Angeles');
    assert.strictEqual(loose('Chicgao').city, 'Chicago');
    assert.strictEqual(loose('Seatle').city, 'Seattle');
  });

  it('does not pull a different real city onto a known one', () => {
    ['Rome', 'Reykjavik', 'Lisbon', 'Dublin', 'Tokyo', 'Portland', 'Houston', 'Miami',
      'Barcelona', 'Toronto', 'Atlanta', 'Berlin', 'Sydney', 'Madrid', 'Nashville']
      .forEach((city) => {
        assert.strictEqual(loose(city).matched, false, city + ' should stay as typed');
        assert.strictEqual(loose(city).city, city);
      });
  });

  it('never spell-corrects short names', () => {
    assert.strictEqual(loose('Tao').matched, false);
    assert.strictEqual(loose('Pari').matched, false);
  });

  it('only accepts exact names when not in loose mode', () => {
    assert.strictEqual(app.resolveCity_('Lisbn', ['Lisbon']).matched, false);
    assert.strictEqual(app.resolveCity_('lisbon, portugal', ['Lisbon']).city, 'Lisbon');
  });

  it('counts a swap of two neighbouring letters as one edit', () => {
    assert.strictEqual(app.editDistance_('chicgao', 'chicago'), 1);
    assert.strictEqual(app.editDistance_('boston', 'bolton'), 1);
    assert.strictEqual(app.editDistance_('austin', 'austin'), 0);
  });

  it('keeps every known city distinct from every other', () => {
    METRO_CITIES.forEach((city) => {
      assert.strictEqual(loose(city).city, city);
      assert.strictEqual(loose(city).corrected, false);
    });
  });
});

describe('city dropdown', () => {
  it('lists the Metro Regions cities alphabetically on /travel', () => {
    const view = openForm(bootstrap(), '/travel');
    const select = blockById(view, 'block_city').element;
    assert.strictEqual(select.type, 'static_select');
    const names = select.options.map((option) => option.value);
    assert.strictEqual(names.length, METRO_CITIES.length);
    assert.strictEqual(names[0], 'Amsterdam');
    assert.ok(names.indexOf('New York City') !== -1);
    assert.deepStrictEqual(Array.from(names), Array.from(names).slice().sort());
  });

  it('offers a text box for cities not on the list, and requires neither alone', () => {
    const view = openForm(bootstrap(), '/travel');
    assert.strictEqual(blockById(view, 'block_city').optional, true);
    assert.strictEqual(blockById(view, 'block_city_other').optional, true);
    assert.strictEqual(blockById(view, 'block_city_other').element.type, 'plain_text_input');
  });

  it('shows the same dropdown on /travel-home', () => {
    const view = openForm(bootstrap(), '/travel-home');
    assert.strictEqual(blockById(view, 'block_city').element.type, 'static_select');
  });

  it('reads the Sheet once, then serves the list from the cache', () => {
    const app = bootstrap();
    openForm(app, '/travel');
    // Empty the tab: a second open must still show the cached cities.
    app._recorder.sheets['Metro Regions']._grid.length = 1;
    const view = openForm(app, '/travel');
    assert.strictEqual(blockById(view, 'block_city').element.options.length, METRO_CITIES.length);
  });

  it('picks up a city added to Metro Regions after the next submission', () => {
    const app = bootstrap();
    openForm(app, '/travel');
    app._recorder.sheets['Metro Regions']._grid.push(['Lisbon', 'Lisbon Metro']);
    submitTrip(app, { picked: 'Denver' });
    const names = blockById(openForm(app, '/travel'), 'block_city').element.options
      .map((option) => option.value);
    assert.ok(names.indexOf('Lisbon') !== -1);
  });

  it('falls back to a plain text box when the list is over Slack\'s 100-option limit', () => {
    const rows = [['City', 'Metro Cluster']];
    for (let i = 0; i < 101; i++) rows.push(['City ' + i, 'Cluster ' + i]);
    const view = openForm(bootstrap({ 'Metro Regions': rows }), '/travel');
    assert.strictEqual(blockById(view, 'block_city').element.type, 'plain_text_input');
    assert.strictEqual(blockById(view, 'block_city_other'), undefined);
  });

  it('falls back to a plain text box when the list cannot be read', () => {
    const app = bootstrap();
    delete app._recorder.sheets['Metro Regions'];
    const view = openForm(app, '/travel');
    assert.strictEqual(blockById(view, 'block_city').element.type, 'plain_text_input');
  });
});

describe('city submission', () => {
  it('logs a city picked from the dropdown', () => {
    const app = bootstrap();
    const ack = submitTrip(app, { picked: 'Los Angeles' });
    assert.strictEqual(ack.view.title.text, 'Trip logged');
    assert.strictEqual(lastTripRow(app)[1], 'Los Angeles');
    assert.strictEqual(lastTripRow(app)[2], 'LA Metro');
    assert.ok(lastDm(app).indexOf('matched it to') === -1);
  });

  it('asks for a city when neither field is filled in', () => {
    const app = bootstrap();
    const ack = submitTrip(app, {});
    assert.strictEqual(ack.response_action, 'errors');
    assert.strictEqual(ack.errors.block_city, 'Enter a destination city.');
  });

  it('uses the typed city when both fields are filled in', () => {
    const app = bootstrap();
    submitTrip(app, { picked: 'Los Angeles', typed: 'Lisbon' });
    assert.strictEqual(lastTripRow(app)[1], 'Lisbon');
  });

  it('settles "New York" onto New York City and says so in the DM', () => {
    const app = bootstrap();
    submitTrip(app, { typed: 'New  York' });
    assert.strictEqual(lastTripRow(app)[1], 'New York City');
    assert.strictEqual(lastTripRow(app)[2], 'NYC Metro');
    const dm = lastDm(app);
    assert.ok(dm.indexOf('You’re in New York City') !== -1);
    assert.ok(dm.indexOf('Norian Caporale-Berkowitz') !== -1);
    assert.ok(dm.indexOf('You typed “New York” and I matched it to New York City') !== -1);
    assert.ok(dm.indexOf('isn’t in our metro list') === -1);
  });

  it('fixes a misspelling and finds the people who live there', () => {
    const app = bootstrap();
    submitTrip(app, { typed: 'Los Angelas' });
    assert.strictEqual(lastTripRow(app)[2], 'LA Metro');
    assert.ok(lastDm(app).indexOf('Matt Auron') !== -1);
  });

  it('says nothing about matching when only the capitals differ', () => {
    const app = bootstrap();
    submitTrip(app, { typed: 'los angeles' });
    assert.strictEqual(lastTripRow(app)[1], 'Los Angeles');
    assert.ok(lastDm(app).indexOf('matched it to') === -1);
  });

  it('keeps an unlisted city as typed and still logs it', () => {
    const app = bootstrap();
    submitTrip(app, { typed: 'Reykjavik' });
    assert.strictEqual(lastTripRow(app)[1], 'Reykjavik');
    assert.strictEqual(lastTripRow(app)[2] || '', '');
    assert.ok(lastDm(app).indexOf('Reykjavik isn’t in our metro list yet') !== -1);
  });

  it('matches an unlisted city to another traveller\'s trip despite a country suffix', () => {
    const log = fixtures.TRAVEL_LOG_ROWS.map((row) => row.slice());
    log.splice(1, 0, ['Roth Herrlinger', 'Reykjavik', '', '2026-12-02', '2026-12-05', '']);
    const app = bootstrap({ 'Travel Log': log });
    submitTrip(app, { typed: 'reykjavik, Iceland' });
    assert.strictEqual(lastTripRow(app)[1], 'Reykjavik');
    assert.ok(lastDm(app).indexOf('Roth Herrlinger') !== -1);
  });

  it('does not merge two unlisted cities on a spelling guess', () => {
    const log = fixtures.TRAVEL_LOG_ROWS.map((row) => row.slice());
    log.splice(1, 0, ['Roth Herrlinger', 'Granada', '', '2026-12-02', '2026-12-05', '']);
    const app = bootstrap({ 'Travel Log': log });
    submitTrip(app, { typed: 'Grenada' });
    assert.strictEqual(lastTripRow(app)[1], 'Grenada');
    assert.ok(lastDm(app).indexOf('Roth Herrlinger') === -1);
  });

  it('settles a typed home base the same way', () => {
    const app = bootstrap();
    app.doPost(slackRequest({
      payload: JSON.stringify({
        type: 'view_submission',
        token: 'verify-token',
        user: { id: 'U_MEL' },
        view: {
          callback_id: 'cowork_compass_home',
          state: { values: {
            block_city: { action_city: { selected_option: null } },
            block_city_other: { action_city_other: { value: 'New York' } }
          } }
        }
      }),
      token: 'verify-token'
    }));
    app.processJobQueue();
    const row = app._recorder.sheets.Overrides._grid[1];
    assert.strictEqual(row[3], 'New York City');
    assert.strictEqual(row[4], 'NYC Metro');
    assert.ok(lastDm(app).indexOf('matched it to New York City') !== -1);
  });
});
