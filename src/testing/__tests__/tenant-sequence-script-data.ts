/**
 * @fileoverview What the scripted sequence of the tenant registry kit does to a correct store: the writes it
 * makes in order, the lookups it asks, the number of calls in all, and the message a step names when the
 * answer of a write, or of the lookup right after it, is changed. The values the kit draws at random are
 * numbered by first appearance.
 *
 * @layer Testing
 */

/** The writes of the script, in order, with the position of each among all the calls. */
export const SEQUENCE_WRITES: readonly (readonly [number, string])[] = [
  [
    44,
    'create [{"id":"conformance-#1","hostLabel":"c#1","domains":["#7.conformance.test","#8.conformance.test"],"displayName":"Conformance #1","status":"active","createdAt":"2030-01-01T00:00:05.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{"k":"c#14"}}]'
  ],
  [
    89,
    'create [{"id":"conformance-#2","hostLabel":"c#2","domains":["#9.conformance.test"],"displayName":"Conformance #2","status":"suspended","createdAt":"2030-01-01T00:00:08.000Z","suspendedAt":"2031-03-03T00:00:00.000Z","deletionScheduledFor":null,"metadata":{"k":"c#15"}}]'
  ],
  [
    134,
    'create [{"id":"conformance-#3","hostLabel":"c#3","domains":["#10.conformance.test"],"displayName":"Conformance #3","status":"pending_deletion","createdAt":"2030-01-01T00:00:11.000Z","suspendedAt":"2031-03-03T00:00:00.000Z","deletionScheduledFor":"2031-05-05T00:00:00.000Z","metadata":{"k":"c#16"}}]'
  ],
  [
    179,
    'create [{"id":"conformance-#4","hostLabel":"c#4","domains":["#11.conformance.test"],"displayName":"Conformance #4","status":"suspended","createdAt":"2030-01-01T00:00:14.000Z","suspendedAt":"2031-03-03T00:00:00.000Z","deletionScheduledFor":null,"metadata":{"k":"c#17"}}]'
  ],
  [
    224,
    'create [{"id":"conformance-#1","hostLabel":"c#18","domains":["#18.conformance.test"],"displayName":"Conformance #18","status":"active","createdAt":"2030-01-01T00:00:23.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [
    274,
    'create [{"id":"conformance-#19","hostLabel":"c#1","domains":["#19.conformance.test"],"displayName":"Conformance #19","status":"active","createdAt":"2030-01-01T00:00:24.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [
    329,
    'create [{"id":"conformance-#20","hostLabel":"c#20","domains":["#21.conformance.test","#7.conformance.test"],"displayName":"Conformance #20","status":"active","createdAt":"2030-01-01T00:00:26.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [
    392,
    'create [{"id":"conformance-#2","hostLabel":"c#22","domains":["#22.conformance.test"],"displayName":"Conformance #22","status":"active","createdAt":"2030-01-01T00:00:27.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [
    460,
    'create [{"id":"conformance-#23","hostLabel":"c#2","domains":["#23.conformance.test"],"displayName":"Conformance #23","status":"active","createdAt":"2030-01-01T00:00:28.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [
    533,
    'create [{"id":"conformance-#24","hostLabel":"c#24","domains":["#25.conformance.test","#9.conformance.test"],"displayName":"Conformance #24","status":"active","createdAt":"2030-01-01T00:00:30.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [
    614,
    'create [{"id":"conformance-#3","hostLabel":"c#26","domains":["#26.conformance.test"],"displayName":"Conformance #26","status":"active","createdAt":"2030-01-01T00:00:31.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [
    700,
    'create [{"id":"conformance-#27","hostLabel":"c#3","domains":["#27.conformance.test"],"displayName":"Conformance #27","status":"active","createdAt":"2030-01-01T00:00:32.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [
    791,
    'create [{"id":"conformance-#28","hostLabel":"c#28","domains":["#29.conformance.test","#10.conformance.test"],"displayName":"Conformance #28","status":"active","createdAt":"2030-01-01T00:00:34.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [890, 'update ["conformance-#1",0,{"displayName":"renamed by the sequence"}]'],
  [989, 'update ["conformance-#1",2,{"displayName":"renamed by the sequence"}]'],
  [1088, 'update ["conformance-#1 ",1,{"displayName":"renamed by the sequence"}]'],
  [1187, 'update ["CONFORMANCE-#1U",1,{"displayName":"renamed by the sequence"}]'],
  [1286, 'update ["conformance-#1",1,{"displayName":"renamed by the sequence"}]'],
  [1385, 'update ["conformance-#1",1,{"hostLabel":"c#6"}]'],
  [1484, 'update ["conformance-#1",3,{"hostLabel":"c#6"}]'],
  [1583, 'update ["conformance-#1 ",2,{"hostLabel":"c#6"}]'],
  [1682, 'update ["CONFORMANCE-#1U",2,{"hostLabel":"c#6"}]'],
  [1781, 'update ["conformance-#1",2,{"hostLabel":"c#6"}]'],
  [1880, 'update ["conformance-#1",2,{"domains":["#8.conformance.test","#12.conformance.test"]}]'],
  [1979, 'update ["conformance-#1",4,{"domains":["#8.conformance.test","#12.conformance.test"]}]'],
  [2078, 'update ["conformance-#1 ",3,{"domains":["#8.conformance.test","#12.conformance.test"]}]'],
  [2177, 'update ["CONFORMANCE-#1U",3,{"domains":["#8.conformance.test","#12.conformance.test"]}]'],
  [2276, 'update ["conformance-#1",3,{"domains":["#8.conformance.test","#12.conformance.test"]}]'],
  [2375, 'update ["conformance-#1",3,{"metadata":{"k2":"x"}}]'],
  [2474, 'update ["conformance-#1",5,{"metadata":{"k2":"x"}}]'],
  [2573, 'update ["conformance-#1 ",4,{"metadata":{"k2":"x"}}]'],
  [2672, 'update ["CONFORMANCE-#1U",4,{"metadata":{"k2":"x"}}]'],
  [2771, 'update ["conformance-#1",4,{"metadata":{"k2":"x"}}]'],
  [2870, 'update ["conformance-#2",0,{"status":"active"}]'],
  [2969, 'update ["conformance-#2",2,{"status":"active"}]'],
  [3068, 'update ["conformance-#2 ",1,{"status":"active"}]'],
  [3167, 'update ["CONFORMANCE-#2U",1,{"status":"active"}]'],
  [3266, 'update ["conformance-#2",1,{"status":"active"}]'],
  [3365, 'update ["conformance-#4",0,{"suspendedAt":"2031-06-06T00:00:00.000Z"}]'],
  [3464, 'update ["conformance-#4",2,{"suspendedAt":"2031-06-06T00:00:00.000Z"}]'],
  [3563, 'update ["conformance-#4 ",1,{"suspendedAt":"2031-06-06T00:00:00.000Z"}]'],
  [3662, 'update ["CONFORMANCE-#4U",1,{"suspendedAt":"2031-06-06T00:00:00.000Z"}]'],
  [3761, 'update ["conformance-#4",1,{"suspendedAt":"2031-06-06T00:00:00.000Z"}]'],
  [3860, 'update ["conformance-#3",0,{"deletionScheduledFor":"2031-07-07T00:00:00.000Z"}]'],
  [3959, 'update ["conformance-#3",2,{"deletionScheduledFor":"2031-07-07T00:00:00.000Z"}]'],
  [4058, 'update ["conformance-#3 ",1,{"deletionScheduledFor":"2031-07-07T00:00:00.000Z"}]'],
  [4157, 'update ["CONFORMANCE-#3U",1,{"deletionScheduledFor":"2031-07-07T00:00:00.000Z"}]'],
  [4256, 'update ["conformance-#3",1,{"deletionScheduledFor":"2031-07-07T00:00:00.000Z"}]'],
  [4355, 'update ["conformance-#1",5,{"domains":["#12.conformance.test"]}]'],
  [4454, 'update ["conformance-#1",6,{"domains":[]}]'],
  [4553, 'update ["conformance-#1",7,{"domains":["#13.conformance.test"]}]'],
  [4652, 'update ["conformance-#1",8,{"displayName":"renamed by the sequence"}]'],
  [4751, 'update ["conformance-#1",9,{"metadata":{"k2":"y"}}]'],
  [
    4850,
    'update ["conformance-#1",10,{"status":"suspended","suspendedAt":"2031-08-08T00:00:00.000Z"}]'
  ],
  [
    4949,
    'update ["conformance-#1",11,{"status":"pending_deletion","deletionScheduledFor":"2031-09-09T00:00:00.000Z"}]'
  ],
  [5048, 'update ["conformance-#4",2,{"hostLabel":"c#1"}]'],
  [5147, 'update ["conformance-#1",12,{"hostLabel":null}]'],
  [5246, 'update ["conformance-#2",2,{"hostLabel":"c#6"}]'],
  [5345, 'update ["conformance-#2",3,{"domains":["#9.conformance.test","#7.conformance.test"]}]'],
  [
    5444,
    'create [{"id":"conformance-#30","hostLabel":"c#2","domains":["#8.conformance.test","#12.conformance.test"],"displayName":"Conformance #30","status":"active","createdAt":"2030-01-01T00:00:35.000Z","suspendedAt":null,"deletionScheduledFor":null,"metadata":{}}]'
  ],
  [5546, 'update ["conformance-#1",13,{"hostLabel":"c#6"}]'],
  [5648, 'update ["conformance-#1",13,{"domains":["#9.conformance.test"]}]'],
  [5750, 'update ["conformance-#1",13,{"hostLabel":"c#1"}]'],
  [5852, 'update ["conformance-#1",13,{"domains":["#11.conformance.test"]}]'],
  [5954, 'update ["conformance-#1",13,{"hostLabel":"c#3"}]'],
  [6056, 'update ["conformance-#1",13,{"domains":["#10.conformance.test"]}]'],
  [6158, 'update ["conformance-#3",2,{"status":"active","deletionScheduledFor":null}]']
]

/** The distinct lookups of the script, in the order they are first asked. */
export const SEQUENCE_LOOKUPS: readonly string[] = [
  'findById ["conformance-#1"]',
  'findById ["conformance-#1 "]',
  'findById ["CONFORMANCE-#1U"]',
  'findById ["conformance-#2"]',
  'findById ["conformance-#2 "]',
  'findById ["CONFORMANCE-#2U"]',
  'findById ["conformance-#3"]',
  'findById ["conformance-#3 "]',
  'findById ["CONFORMANCE-#3U"]',
  'findById ["conformance-#4"]',
  'findById ["conformance-#4 "]',
  'findById ["CONFORMANCE-#4U"]',
  'findById ["conformance-#5"]',
  'findById ["conformance-#5 "]',
  'findById ["CONFORMANCE-#5U"]',
  'findByHostLabel ["c#1"]',
  'findByHostLabel ["c#1.unrelated.test"]',
  'findByHostLabel ["c#2"]',
  'findByHostLabel ["c#2.unrelated.test"]',
  'findByHostLabel ["c#3"]',
  'findByHostLabel ["c#3.unrelated.test"]',
  'findByHostLabel ["c#4"]',
  'findByHostLabel ["c#4.unrelated.test"]',
  'findByHostLabel ["c#6"]',
  'findByHostLabel ["c#6.unrelated.test"]',
  'findByDomain ["#7.conformance.test"]',
  'findByDomain ["www.#7.conformance.test"]',
  'findByDomain ["c#1.unrelated.test"]',
  'findByDomain ["#8.conformance.test"]',
  'findByDomain ["www.#8.conformance.test"]',
  'findByDomain ["#9.conformance.test"]',
  'findByDomain ["www.#9.conformance.test"]',
  'findByDomain ["c#2.unrelated.test"]',
  'findByDomain ["#10.conformance.test"]',
  'findByDomain ["www.#10.conformance.test"]',
  'findByDomain ["c#3.unrelated.test"]',
  'findByDomain ["#11.conformance.test"]',
  'findByDomain ["www.#11.conformance.test"]',
  'findByDomain ["c#4.unrelated.test"]',
  'findByDomain ["#12.conformance.test"]',
  'findByDomain ["www.#12.conformance.test"]',
  'findByDomain ["c#6.unrelated.test"]',
  'findByDomain ["#13.conformance.test"]',
  'findByDomain ["www.#13.conformance.test"]',
  'findByHostLabel ["c#18"]',
  'findByHostLabel ["c#18.unrelated.test"]',
  'findByDomain ["#18.conformance.test"]',
  'findByDomain ["www.#18.conformance.test"]',
  'findByDomain ["c#18.unrelated.test"]',
  'findById ["conformance-#19"]',
  'findById ["conformance-#19 "]',
  'findById ["CONFORMANCE-#19U"]',
  'findByDomain ["#19.conformance.test"]',
  'findByDomain ["www.#19.conformance.test"]',
  'findById ["conformance-#20"]',
  'findById ["conformance-#20 "]',
  'findById ["CONFORMANCE-#20U"]',
  'findByHostLabel ["c#20"]',
  'findByHostLabel ["c#20.unrelated.test"]',
  'findByDomain ["#21.conformance.test"]',
  'findByDomain ["www.#21.conformance.test"]',
  'findByDomain ["c#20.unrelated.test"]',
  'findByHostLabel ["c#22"]',
  'findByHostLabel ["c#22.unrelated.test"]',
  'findByDomain ["#22.conformance.test"]',
  'findByDomain ["www.#22.conformance.test"]',
  'findByDomain ["c#22.unrelated.test"]',
  'findById ["conformance-#23"]',
  'findById ["conformance-#23 "]',
  'findById ["CONFORMANCE-#23U"]',
  'findByDomain ["#23.conformance.test"]',
  'findByDomain ["www.#23.conformance.test"]',
  'findById ["conformance-#24"]',
  'findById ["conformance-#24 "]',
  'findById ["CONFORMANCE-#24U"]',
  'findByHostLabel ["c#24"]',
  'findByHostLabel ["c#24.unrelated.test"]',
  'findByDomain ["#25.conformance.test"]',
  'findByDomain ["www.#25.conformance.test"]',
  'findByDomain ["c#24.unrelated.test"]',
  'findByHostLabel ["c#26"]',
  'findByHostLabel ["c#26.unrelated.test"]',
  'findByDomain ["#26.conformance.test"]',
  'findByDomain ["www.#26.conformance.test"]',
  'findByDomain ["c#26.unrelated.test"]',
  'findById ["conformance-#27"]',
  'findById ["conformance-#27 "]',
  'findById ["CONFORMANCE-#27U"]',
  'findByDomain ["#27.conformance.test"]',
  'findByDomain ["www.#27.conformance.test"]',
  'findById ["conformance-#28"]',
  'findById ["conformance-#28 "]',
  'findById ["CONFORMANCE-#28U"]',
  'findByHostLabel ["c#28"]',
  'findByHostLabel ["c#28.unrelated.test"]',
  'findByDomain ["#29.conformance.test"]',
  'findByDomain ["www.#29.conformance.test"]',
  'findByDomain ["c#28.unrelated.test"]',
  'findById ["conformance-#30"]',
  'findById ["conformance-#30 "]',
  'findById ["CONFORMANCE-#30U"]'
]

/** The calls the script makes in all. */
export const SEQUENCE_CALLS = 6260

/** The message the run ends with when the answer of the call at a position is changed. */
export const SEQUENCE_MESSAGES: readonly (readonly [number, string])[] = [
  [
    0,
    'state.sequence step 0 (before any write): findById(conformance-#1): expected "null", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    15,
    'state.sequence step 0 (before any write): findByHostLabel(c#1): expected "null", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    25,
    'state.sequence step 0 (before any write): findByDomain(#7.conformance.test): expected "null", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    44,
    'state.sequence step 1 (a tenant is stored): store conformance-#1: displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    45,
    'state.sequence step 1 (a tenant is stored): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    89,
    'state.sequence step 2 (a tenant is stored): store conformance-#2: displayName expected "Conformance #2", received "Conformance #2 changed"; version expected 1, received 8'
  ],
  [
    90,
    'state.sequence step 2 (a tenant is stored): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    134,
    'state.sequence step 3 (a tenant is stored): store conformance-#3: displayName expected "Conformance #3", received "Conformance #3 changed"; version expected 1, received 8'
  ],
  [
    135,
    'state.sequence step 3 (a tenant is stored): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    179,
    'state.sequence step 4 (a tenant is stored): store conformance-#4: displayName expected "Conformance #4", received "Conformance #4 changed"; version expected 1, received 8'
  ],
  [
    180,
    'state.sequence step 4 (a tenant is stored): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    224,
    'state.sequence step 5 (create refused: id held by a active tenant): create conformance-#1: expected "conflict:id", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    225,
    'state.sequence step 5 (create refused: id held by a active tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    274,
    'state.sequence step 6 (create refused: label held by a active tenant): create conformance-#19: expected "conflict:hostLabel", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    275,
    'state.sequence step 6 (create refused: label held by a active tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    329,
    'state.sequence step 7 (create refused: domain held by a active tenant): create conformance-#20: expected "conflict:domain", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    330,
    'state.sequence step 7 (create refused: domain held by a active tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    392,
    'state.sequence step 8 (create refused: id held by a suspended tenant): create conformance-#2: expected "conflict:id", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    393,
    'state.sequence step 8 (create refused: id held by a suspended tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    460,
    'state.sequence step 9 (create refused: label held by a suspended tenant): create conformance-#23: expected "conflict:hostLabel", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    461,
    'state.sequence step 9 (create refused: label held by a suspended tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    533,
    'state.sequence step 10 (create refused: domain held by a suspended tenant): create conformance-#24: expected "conflict:domain", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    534,
    'state.sequence step 10 (create refused: domain held by a suspended tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    614,
    'state.sequence step 11 (create refused: id held by a pending_deletion tenant): create conformance-#3: expected "conflict:id", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    615,
    'state.sequence step 11 (create refused: id held by a pending_deletion tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    700,
    'state.sequence step 12 (create refused: label held by a pending_deletion tenant): create conformance-#27: expected "conflict:hostLabel", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    701,
    'state.sequence step 12 (create refused: label held by a pending_deletion tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    791,
    'state.sequence step 13 (create refused: domain held by a pending_deletion tenant): create conformance-#28: expected "conflict:domain", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    792,
    'state.sequence step 13 (create refused: domain held by a pending_deletion tenant): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    890,
    'state.sequence step 14 (displayName alone, version below the stored one): update conformance-#1 at version 0: expected "stale", received "not_found"'
  ],
  [
    891,
    'state.sequence step 14 (displayName alone, version below the stored one): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    989,
    'state.sequence step 15 (displayName alone, version above the stored one): update conformance-#1 at version 2: expected "stale", received "not_found"'
  ],
  [
    990,
    'state.sequence step 15 (displayName alone, version above the stored one): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    1088,
    'state.sequence step 16 (displayName alone, id near the stored one): update conformance-#1  at version 1: expected "not_found", received "stale"'
  ],
  [
    1089,
    'state.sequence step 16 (displayName alone, id near the stored one): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    1187,
    'state.sequence step 17 (displayName alone, id near the stored one): update CONFORMANCE-#1U at version 1: expected "not_found", received "stale"'
  ],
  [
    1188,
    'state.sequence step 17 (displayName alone, id near the stored one): findById(conformance-#1): displayName expected "Conformance #1", received "Conformance #1 changed"; version expected 1, received 8'
  ],
  [
    1286,
    'state.sequence step 18 (displayName alone): update conformance-#1 at version 1: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 2, received 9'
  ],
  [
    1287,
    'state.sequence step 18 (displayName alone): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 2, received 9'
  ],
  [
    1385,
    'state.sequence step 19 (hostLabel alone, version below the stored one): update conformance-#1 at version 1: expected "stale", received "not_found"'
  ],
  [
    1386,
    'state.sequence step 19 (hostLabel alone, version below the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 2, received 9'
  ],
  [
    1484,
    'state.sequence step 20 (hostLabel alone, version above the stored one): update conformance-#1 at version 3: expected "stale", received "not_found"'
  ],
  [
    1485,
    'state.sequence step 20 (hostLabel alone, version above the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 2, received 9'
  ],
  [
    1583,
    'state.sequence step 21 (hostLabel alone, id near the stored one): update conformance-#1  at version 2: expected "not_found", received "stale"'
  ],
  [
    1584,
    'state.sequence step 21 (hostLabel alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 2, received 9'
  ],
  [
    1682,
    'state.sequence step 22 (hostLabel alone, id near the stored one): update CONFORMANCE-#1U at version 2: expected "not_found", received "stale"'
  ],
  [
    1683,
    'state.sequence step 22 (hostLabel alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 2, received 9'
  ],
  [
    1781,
    'state.sequence step 23 (hostLabel alone): update conformance-#1 at version 2: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 3, received 10'
  ],
  [
    1782,
    'state.sequence step 23 (hostLabel alone): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 3, received 10'
  ],
  [
    1880,
    'state.sequence step 24 (domains alone, version below the stored one): update conformance-#1 at version 2: expected "stale", received "not_found"'
  ],
  [
    1881,
    'state.sequence step 24 (domains alone, version below the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 3, received 10'
  ],
  [
    1979,
    'state.sequence step 25 (domains alone, version above the stored one): update conformance-#1 at version 4: expected "stale", received "not_found"'
  ],
  [
    1980,
    'state.sequence step 25 (domains alone, version above the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 3, received 10'
  ],
  [
    2078,
    'state.sequence step 26 (domains alone, id near the stored one): update conformance-#1  at version 3: expected "not_found", received "stale"'
  ],
  [
    2079,
    'state.sequence step 26 (domains alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 3, received 10'
  ],
  [
    2177,
    'state.sequence step 27 (domains alone, id near the stored one): update CONFORMANCE-#1U at version 3: expected "not_found", received "stale"'
  ],
  [
    2178,
    'state.sequence step 27 (domains alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 3, received 10'
  ],
  [
    2276,
    'state.sequence step 28 (domains alone): update conformance-#1 at version 3: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 4, received 11'
  ],
  [
    2277,
    'state.sequence step 28 (domains alone): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 4, received 11'
  ],
  [
    2375,
    'state.sequence step 29 (metadata alone, version below the stored one): update conformance-#1 at version 3: expected "stale", received "not_found"'
  ],
  [
    2376,
    'state.sequence step 29 (metadata alone, version below the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 4, received 11'
  ],
  [
    2474,
    'state.sequence step 30 (metadata alone, version above the stored one): update conformance-#1 at version 5: expected "stale", received "not_found"'
  ],
  [
    2475,
    'state.sequence step 30 (metadata alone, version above the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 4, received 11'
  ],
  [
    2573,
    'state.sequence step 31 (metadata alone, id near the stored one): update conformance-#1  at version 4: expected "not_found", received "stale"'
  ],
  [
    2574,
    'state.sequence step 31 (metadata alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 4, received 11'
  ],
  [
    2672,
    'state.sequence step 32 (metadata alone, id near the stored one): update CONFORMANCE-#1U at version 4: expected "not_found", received "stale"'
  ],
  [
    2673,
    'state.sequence step 32 (metadata alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 4, received 11'
  ],
  [
    2771,
    'state.sequence step 33 (metadata alone): update conformance-#1 at version 4: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    2772,
    'state.sequence step 33 (metadata alone): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    2870,
    'state.sequence step 34 (status alone, version below the stored one): update conformance-#2 at version 0: expected "stale", received "not_found"'
  ],
  [
    2871,
    'state.sequence step 34 (status alone, version below the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    2969,
    'state.sequence step 35 (status alone, version above the stored one): update conformance-#2 at version 2: expected "stale", received "not_found"'
  ],
  [
    2970,
    'state.sequence step 35 (status alone, version above the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3068,
    'state.sequence step 36 (status alone, id near the stored one): update conformance-#2  at version 1: expected "not_found", received "stale"'
  ],
  [
    3069,
    'state.sequence step 36 (status alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3167,
    'state.sequence step 37 (status alone, id near the stored one): update CONFORMANCE-#2U at version 1: expected "not_found", received "stale"'
  ],
  [
    3168,
    'state.sequence step 37 (status alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3266,
    'state.sequence step 38 (status alone): update conformance-#2 at version 1: displayName expected "Conformance #2", received "Conformance #2 changed"; version expected 2, received 9'
  ],
  [
    3267,
    'state.sequence step 38 (status alone): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3365,
    'state.sequence step 39 (suspendedAt alone, version below the stored one): update conformance-#4 at version 0: expected "stale", received "not_found"'
  ],
  [
    3366,
    'state.sequence step 39 (suspendedAt alone, version below the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3464,
    'state.sequence step 40 (suspendedAt alone, version above the stored one): update conformance-#4 at version 2: expected "stale", received "not_found"'
  ],
  [
    3465,
    'state.sequence step 40 (suspendedAt alone, version above the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3563,
    'state.sequence step 41 (suspendedAt alone, id near the stored one): update conformance-#4  at version 1: expected "not_found", received "stale"'
  ],
  [
    3564,
    'state.sequence step 41 (suspendedAt alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3662,
    'state.sequence step 42 (suspendedAt alone, id near the stored one): update CONFORMANCE-#4U at version 1: expected "not_found", received "stale"'
  ],
  [
    3663,
    'state.sequence step 42 (suspendedAt alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3761,
    'state.sequence step 43 (suspendedAt alone): update conformance-#4 at version 1: displayName expected "Conformance #4", received "Conformance #4 changed"; version expected 2, received 9'
  ],
  [
    3762,
    'state.sequence step 43 (suspendedAt alone): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3860,
    'state.sequence step 44 (deletionScheduledFor alone, version below the stored one): update conformance-#3 at version 0: expected "stale", received "not_found"'
  ],
  [
    3861,
    'state.sequence step 44 (deletionScheduledFor alone, version below the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    3959,
    'state.sequence step 45 (deletionScheduledFor alone, version above the stored one): update conformance-#3 at version 2: expected "stale", received "not_found"'
  ],
  [
    3960,
    'state.sequence step 45 (deletionScheduledFor alone, version above the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    4058,
    'state.sequence step 46 (deletionScheduledFor alone, id near the stored one): update conformance-#3  at version 1: expected "not_found", received "stale"'
  ],
  [
    4059,
    'state.sequence step 46 (deletionScheduledFor alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    4157,
    'state.sequence step 47 (deletionScheduledFor alone, id near the stored one): update CONFORMANCE-#3U at version 1: expected "not_found", received "stale"'
  ],
  [
    4158,
    'state.sequence step 47 (deletionScheduledFor alone, id near the stored one): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    4256,
    'state.sequence step 48 (deletionScheduledFor alone): update conformance-#3 at version 1: displayName expected "Conformance #3", received "Conformance #3 changed"; version expected 2, received 9'
  ],
  [
    4257,
    'state.sequence step 48 (deletionScheduledFor alone): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 5, received 12'
  ],
  [
    4355,
    'state.sequence step 49 (domains replaced): update conformance-#1 at version 5: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 6, received 13'
  ],
  [
    4356,
    'state.sequence step 49 (domains replaced): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 6, received 13'
  ],
  [
    4454,
    'state.sequence step 50 (domains replaced): update conformance-#1 at version 6: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 7, received 14'
  ],
  [
    4455,
    'state.sequence step 50 (domains replaced): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 7, received 14'
  ],
  [
    4553,
    'state.sequence step 51 (domains replaced): update conformance-#1 at version 7: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 8, received 15'
  ],
  [
    4554,
    'state.sequence step 51 (domains replaced): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 8, received 15'
  ],
  [
    4652,
    'state.sequence step 52 (display name repeated, as the tenant already holds it): update conformance-#1 at version 8: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 9, received 16'
  ],
  [
    4653,
    'state.sequence step 52 (display name repeated, as the tenant already holds it): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 9, received 16'
  ],
  [
    4751,
    'state.sequence step 53 (metadata with the same keys and a new value): update conformance-#1 at version 9: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 10, received 17'
  ],
  [
    4752,
    'state.sequence step 53 (metadata with the same keys and a new value): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 10, received 17'
  ],
  [
    4850,
    'state.sequence step 54 (enters suspended): update conformance-#1 at version 10: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 11, received 18'
  ],
  [
    4851,
    'state.sequence step 54 (enters suspended): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 11, received 18'
  ],
  [
    4949,
    'state.sequence step 55 (enters pending_deletion): update conformance-#1 at version 11: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 12, received 19'
  ],
  [
    4950,
    'state.sequence step 55 (enters pending_deletion): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 12, received 19'
  ],
  [
    5048,
    'state.sequence step 56 (takes a label another gave up): update conformance-#4 at version 2: displayName expected "Conformance #4", received "Conformance #4 changed"; version expected 3, received 10'
  ],
  [
    5049,
    'state.sequence step 56 (takes a label another gave up): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 12, received 19'
  ],
  [
    5147,
    'state.sequence step 57 (gives its label up): update conformance-#1 at version 12: displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5148,
    'state.sequence step 57 (gives its label up): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5246,
    'state.sequence step 58 (takes the label just given up): update conformance-#2 at version 2: displayName expected "Conformance #2", received "Conformance #2 changed"; version expected 3, received 10'
  ],
  [
    5247,
    'state.sequence step 58 (takes the label just given up): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5345,
    'state.sequence step 59 (takes a domain another gave up): update conformance-#2 at version 3: displayName expected "Conformance #2", received "Conformance #2 changed"; version expected 4, received 11'
  ],
  [
    5346,
    'state.sequence step 59 (takes a domain another gave up): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5444,
    'state.sequence step 60 (create takes a label and domains others gave up or emptied away): create conformance-#30: displayName expected "Conformance #30", received "Conformance #30 changed"; version expected 1, received 8'
  ],
  [
    5445,
    'state.sequence step 60 (create takes a label and domains others gave up or emptied away): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5546,
    'state.sequence step 61 (label held by a active tenant): update conformance-#1 at version 13: expected "conflict:hostLabel", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    5547,
    'state.sequence step 61 (label held by a active tenant): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5648,
    'state.sequence step 62 (domain held by a active tenant): update conformance-#1 at version 13: expected "conflict:domain", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    5649,
    'state.sequence step 62 (domain held by a active tenant): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5750,
    'state.sequence step 63 (label held by a suspended tenant): update conformance-#1 at version 13: expected "conflict:hostLabel", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    5751,
    'state.sequence step 63 (label held by a suspended tenant): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5852,
    'state.sequence step 64 (domain held by a suspended tenant): update conformance-#1 at version 13: expected "conflict:domain", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    5853,
    'state.sequence step 64 (domain held by a suspended tenant): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    5954,
    'state.sequence step 65 (label held by a pending_deletion tenant): update conformance-#1 at version 13: expected "conflict:hostLabel", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    5955,
    'state.sequence step 65 (label held by a pending_deletion tenant): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    6056,
    'state.sequence step 66 (domain held by a pending_deletion tenant): update conformance-#1 at version 13: expected "conflict:domain", received {"id":"stranger","displayName":"stranger","hostLabel":null,"domains":[],"metadata":{},"status":"active","suspendedAt":null,"deletionScheduledFor":null,"version":1,"createdAt":"1970-01-01T00:00:00.000Z"}'
  ],
  [
    6057,
    'state.sequence step 66 (domain held by a pending_deletion tenant): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ],
  [
    6158,
    'state.sequence step 67 (leaves pending_deletion): update conformance-#3 at version 2: displayName expected "Conformance #3", received "Conformance #3 changed"; version expected 3, received 10'
  ],
  [
    6159,
    'state.sequence step 67 (leaves pending_deletion): findById(conformance-#1): displayName expected "renamed by the sequence", received "renamed by the sequence changed"; version expected 13, received 20'
  ]
]
