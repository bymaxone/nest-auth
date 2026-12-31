/**
 * @fileoverview What the cases of the authentication event kit whose arrangement matters ask of a
 * store: the calls each makes, in order, as `__tests__/auth-event-call-script.ts` writes them, with
 * the random draws of the kit fixed at one half. Spec-only.
 *
 * @layer Testing
 */

/** The script of each case, by case name. */
export const CALL_SCRIPTS: Readonly<Record<string, readonly string[]>> = {
  'append.copy-in': [
    'append "#1" {"at":"+1000","type":"register","tenantId":"tenant-#2","userId":"#3"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2"}'
  ],
  'append.text-verbatim': [
    'append "#1" {"at":"+1000","tenantId":"tenant-#2","userId":"#3","ip":"FE80::ABCD","userAgent":"\u00e9 xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx \u00fc "}',
    'append "#4" {"at":"+2000","tenantId":"tenant-#2","userId":"#5","email":"A+b%_@Example.COM","ip":"203.0.113.x"}',
    'append "#6" {"at":"+3000","tenantId":"tenant-#2","userId":"#7","ip":"unknown","userAgent":""}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2"}'
  ],
  'count-ip.distinct-per-address': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+60010","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+60020","tenantId":"tenant-#2","userId":"#3","ip":"203.0.113.8"}',
    'countByIp {"from":"+0","to":"+0","tenantId":"tenant-#2","topN":5}'
  ],
  'count-ip.distinct-users': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+60001","tenantId":"tenant-#2","userId":"#3"}',
    'append "#5" {"at":"+60010","tenantId":"tenant-#2","userId":"#6"}',
    'append "#7" {"at":"+60020","tenantId":"tenant-#2","userId":null}',
    'append "#8" {"at":"+60021","tenantId":"tenant-#2","userId":null}',
    'countByIp {"from":"+0","to":"+0","tenantId":"tenant-#2","topN":5}'
  ],
  'count-ip.same-id-in-two-tenants': [
    'append "#1" {"at":"+43200000","tenantId":"tenant-#2","userId":"#3","ip":"conformance-#4"}',
    'append "#5" {"at":"+43200001","tenantId":"tenant-#2","userId":"#3","ip":"conformance-#4"}',
    'append "#6" {"at":"+43200002","tenantId":"tenant-#7","userId":"#3","ip":"conformance-#4"}',
    'countByIp {"from":"+43200000","to":"+43200010","tenantIds":["tenant-#2","tenant-#7"],"topN":100}'
  ],
  'count-ip.same-id-on-two-planes': [
    'append "#1" {"at":"+43200000","tenantId":"","userId":"#2","ip":"conformance-#3"}',
    'append "#4" {"at":"+43200001","plane":"platform","tenantId":"","userId":"#2","ip":"conformance-#3"}',
    'append "#5" {"at":"+43200002","plane":"platform","tenantId":"","userId":"#2","ip":"conformance-#3"}',
    'countByIp {"from":"+43200000","to":"+43200010","tenantId":"","topN":100}'
  ],
  'count-ip.top-n': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3","ip":"203.0.113.10"}',
    'append "#4" {"at":"+60001","tenantId":"tenant-#2","userId":"#5","ip":"203.0.113.10"}',
    'append "#6" {"at":"+60002","tenantId":"tenant-#2","userId":"#7","ip":"203.0.113.10"}',
    'append "#8" {"at":"+60003","tenantId":"tenant-#2","userId":"#9","ip":"203.0.113.10"}',
    'append "#10" {"at":"+60004","tenantId":"tenant-#2","userId":"#11","ip":"203.0.113.10"}',
    'append "#12" {"at":"+60010","tenantId":"tenant-#2","userId":"#13","ip":"203.0.113.11"}',
    'append "#14" {"at":"+60011","tenantId":"tenant-#2","userId":"#15","ip":"203.0.113.11"}',
    'append "#16" {"at":"+60012","tenantId":"tenant-#2","userId":"#17","ip":"203.0.113.11"}',
    'append "#18" {"at":"+60013","tenantId":"tenant-#2","userId":"#19","ip":"203.0.113.11"}',
    'append "#20" {"at":"+60020","tenantId":"tenant-#2","userId":"#21","ip":"203.0.113.12"}',
    'append "#22" {"at":"+60021","tenantId":"tenant-#2","userId":"#23","ip":"203.0.113.12"}',
    'append "#24" {"at":"+60022","tenantId":"tenant-#2","userId":"#25","ip":"203.0.113.12"}',
    'append "#26" {"at":"+60030","tenantId":"tenant-#2","userId":"#27","ip":"203.0.113.13"}',
    'append "#28" {"at":"+60031","tenantId":"tenant-#2","userId":"#29","ip":"203.0.113.13"}',
    'append "#30" {"at":"+60040","tenantId":"tenant-#2","userId":"#31","ip":"203.0.113.14"}',
    'countByIp {"from":"+0","to":"+0","tenantId":"tenant-#2","topN":3}'
  ],
  'count-ip.top-n-one': [
    'append "#1" {"at":"+60010","tenantId":"tenant-#2","userId":"#3","ip":"203.0.113.1"}',
    'append "#4" {"at":"+60000","tenantId":"tenant-#2","userId":"#5","ip":"203.0.113.2"}',
    'append "#6" {"at":"+60001","tenantId":"tenant-#2","userId":"#7","ip":"203.0.113.2"}',
    'countByIp {"from":"+0","to":"+0","tenantId":"tenant-#2","topN":1}'
  ],
  'list.copy-out': [
    'append "#1" {"at":"+1000","tenantId":"tenant-#2","userId":"#3"}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","limit":10}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","limit":10}'
  ],
  'list.filter.before-limit': [
    'append "#1" {"at":"+1000","type":"logout","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+2000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+3000","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+4000","tenantId":"tenant-#2","userId":"#9"}',
    'append "#10" {"at":"+5000","tenantId":"tenant-#2","userId":"#11"}',
    'append "#12" {"at":"+6000","tenantId":"tenant-#2","userId":"#13"}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","types":["logout"],"limit":1}'
  ],
  'list.filter.combined': [
    'append "#1" {"at":"+1000","type":"logout","tenantId":"tenant-#2","userId":"#3","ip":"203.0.113.50"}',
    'append "#4" {"at":"+2000","type":"logout","tenantId":"tenant-#2","userId":"#3","ip":"203.0.113.51"}',
    'append "#5" {"at":"+3000","type":"logout","tenantId":"tenant-#2","userId":"#6","ip":"203.0.113.50"}',
    'append "#7" {"at":"+4000","tenantId":"tenant-#2","userId":"#3","ip":"203.0.113.50"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","userId":"#3","ip":"203.0.113.50","types":["logout"]}'
  ],
  'list.filter.email': [
    'append "#1" {"at":"+1000","tenantId":"tenant-#2","userId":"#3","email":"<tag>+A%_@Example.COM"}',
    'append "#4" {"at":"+2000","tenantId":"tenant-#2","userId":"#5","email":"<tag>+a%_@example.com"}',
    'append "#6" {"at":"+3000","tenantId":"tenant-#2","userId":"#7","email":"<tag>+AXY@Example.COM"}',
    'append "#8" {"at":"+4000","tenantId":"tenant-#2","userId":"#9","email":"<tag>.c@x.io"}',
    'append "#10" {"at":"+5000","tenantId":"tenant-#2","userId":"#11","email":"<tag>xc@x.io"}',
    'append "#12" {"at":"+6000","tenantId":"tenant-#2","userId":"#13","email":null}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","email":"<tag>+A%_@Example.COM"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","email":"<tag>+a%_@example.com"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","email":"<tag>.c@x.io"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","email":"%"}'
  ],
  'list.filter.reasons': [
    'append "#1" {"at":"+1000","type":"sessions_revoked","tenantId":"tenant-#2","userId":"#3","reason":"logout"}',
    'append "#4" {"at":"+2000","type":"login_failed","tenantId":"tenant-#2","userId":"#5","reason":"locked_out"}',
    'append "#6" {"at":"+3000","type":"logout","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+4000","tenantId":"tenant-#2","userId":"#9"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","reasons":["logout"]}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","reasons":["logout","locked_out"]}'
  ],
  'list.filter.session-family': [
    'append "#1" {"at":"+1000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+2000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+3000","tenantId":"tenant-#2","userId":"#7","sessionFamily":null}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","sessionFamily":"#8"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","sessionFamily":"#9"}'
  ],
  'list.filter.types': [
    'append "#1" {"at":"+1000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+2000","type":"logout","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+3000","type":"register","tenantId":"tenant-#2","userId":"#7"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","types":["login","logout"]}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","types":["register"]}'
  ],
  'list.filter.types-and-reasons': [
    'append "#1" {"at":"+1000","type":"login_failed","tenantId":"tenant-#2","userId":"#3","reason":"locked_out"}',
    'append "#4" {"at":"+2000","type":"login_failed","tenantId":"tenant-#2","userId":"#5","reason":"invalid_credentials"}',
    'append "#6" {"at":"+3000","type":"sessions_revoked","tenantId":"tenant-#2","userId":"#7","reason":"logout"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","types":["login_failed"],"reasons":["locked_out","logout"]}'
  ],
  'list.filter.user-id': [
    'append "#1" {"at":"+1000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+2000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+3000","tenantId":"tenant-#2","userId":null}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","userId":"#3"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2","userId":"#5"}'
  ],
  'list.order.newest-first': [
    'append "#1" {"at":"+62000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+63000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+61000","tenantId":"tenant-#2","userId":"#7"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2"}'
  ],
  'list.page.cursor-small': [
    'append "#1" {"at":"+1000","type":"login_failed","tenantId":"tenant-#2","userId":"#3","reason":"locked_out"}',
    'append "#4" {"at":"+2000","type":"login_failed","tenantId":"tenant-#2","userId":"#3","reason":"locked_out"}',
    'list {"from":"+0","to":"+0","tenantIds":["tenant-#2","tenant-#5","tenant-#6","tenant-#7","tenant-#8","tenant-#9","tenant-#10","tenant-#11","tenant-#12","tenant-#13","tenant-#14","tenant-#15","tenant-#16","tenant-#17","tenant-#18","tenant-#19","tenant-#20","tenant-#21","tenant-#22","tenant-#23","tenant-#24","tenant-#25","tenant-#26","tenant-#27","tenant-#28","tenant-#29","tenant-#30","tenant-#31","tenant-#32","tenant-#33","tenant-#34","tenant-#35","tenant-#36","tenant-#37","tenant-#38","tenant-#39","tenant-#40","tenant-#41","tenant-#42","tenant-#43","tenant-#44","tenant-#45","tenant-#46","tenant-#47","tenant-#48","tenant-#49","tenant-#50","tenant-#51","tenant-#52","tenant-#53"],"types":["login_failed"],"reasons":["locked_out"],"userId":"#3","email":"#3@conformance.test","ip":"203.0.113.7","sessionFamily":"#3","plane":"dashboard","limit":1}'
  ],
  'list.page.cursor-survives-append': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+61000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+62000","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+63000","tenantId":"tenant-#2","userId":"#9"}',
    'append "#10" {"at":"+64000","tenantId":"tenant-#2","userId":"#11"}',
    'append "#12" {"at":"+65000","tenantId":"tenant-#2","userId":"#13"}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","limit":2}',
    'append "#14" {"at":"+70000","tenantId":"tenant-#2","userId":"#15"}',
    'append "#16" {"at":"+71000","tenantId":"tenant-#2","userId":"#17"}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","limit":100,"cursor":"<cursor>"}'
  ],
  'list.page.cursor-survives-purge': [
    'append "#1" {"at":"+65000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+64000","tenantId":"tenant-#5","userId":"#6"}',
    'append "#7" {"at":"+63000","tenantId":"tenant-#2","userId":"#8"}',
    'append "#9" {"at":"+62000","tenantId":"tenant-#2","userId":"#10"}',
    'append "#11" {"at":"+61000","tenantId":"tenant-#5","userId":"#12"}',
    'list {"from":"+0","to":"+0","tenantIds":["tenant-#5","tenant-#2"],"limit":2}',
    'purge {"tenantId":"tenant-#5","before":"+64001","limit":100}',
    'list {"from":"+0","to":"+0","tenantIds":["tenant-#5","tenant-#2"],"limit":100,"cursor":"<cursor>"}'
  ],
  'list.page.empty': ['list {"from":"+0","to":"+0","tenantId":"tenant-#1","limit":10}'],
  'list.page.last-page-has-no-cursor': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+61000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+62000","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+63000","tenantId":"tenant-#2","userId":"#9"}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","limit":4}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","limit":2}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","limit":2,"cursor":"<cursor>"}'
  ],
  'list.page.ties-across-pages': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+60000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+60000","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+60000","tenantId":"tenant-#2","userId":"#9"}',
    'append "#10" {"at":"+60000","tenantId":"tenant-#2","userId":"#11"}',
    'list {"from":"+0","to":"+0","limit":2,"tenantId":"tenant-#2"}',
    'list {"from":"+0","to":"+0","limit":2,"tenantId":"tenant-#2","cursor":"<cursor>"}',
    'list {"from":"+0","to":"+0","limit":2,"tenantId":"tenant-#2","cursor":"<cursor>"}'
  ],
  'list.row-shape': [
    'append "#1" {"at":"+1000","tenantId":"tenant-#2","userId":"#3"}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2"}'
  ],
  'list.signal-accepted': [
    'append "#1" {"at":"+1000","tenantId":"tenant-#2","userId":"#3"}',
    'list {"from":"+0","to":"+0","tenantId":"tenant-#2","limit":10} {"signal":{}}'
  ],
  'list.window.from-inclusive': [
    'append "#1" {"at":"+59000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+60000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+61000","tenantId":"tenant-#2","userId":"#7"}',
    'list {"from":"+60000","to":"+65000","limit":100,"tenantId":"tenant-#2"}'
  ],
  'list.window.millisecond-precision': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+60001","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+60002","tenantId":"tenant-#2","userId":"#7"}',
    'list {"from":"+60001","to":"+60002","limit":100,"tenantId":"tenant-#2"}'
  ],
  'purge.older-than-before-only': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+61000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+62000","tenantId":"tenant-#2","userId":"#7"}',
    'purge {"tenantId":"tenant-#2","before":"+61000","limit":100}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2"}'
  ],
  'purge.platform-scope': [
    'append "#1" {"at":"+60000","plane":"platform","tenantId":"","userId":null}',
    'append "#2" {"at":"+60000","tenantId":"tenant-#3","userId":"#4"}',
    'purge {"tenantId":"","before":"+65000","limit":1000}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#3"}',
    'list {"from":"+0","to":"+65000","limit":100,"tenantId":"","plane":"platform"}'
  ],
  'purge.reads-agree': [
    'append "#1" {"at":"+60000","type":"login_failed","tenantId":"tenant-#2","userId":"#3","reason":"locked_out"}',
    'append "#4" {"at":"+61000","type":"login_failed","tenantId":"tenant-#2","userId":"#5","reason":"locked_out"}',
    'purge {"tenantId":"tenant-#2","before":"+61000","limit":100}',
    'countByReason {"from":"+0","to":"+0","tenantId":"tenant-#2"}',
    'countByIp {"from":"+0","to":"+0","tenantId":"tenant-#2","topN":10}'
  ],
  'purge.tenant-scope': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+60000","tenantId":"tenant-#5","userId":"#6"}',
    'purge {"tenantId":"tenant-#2","before":"+65000","limit":100}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#5"}'
  ],
  'purge.unscoped-all-tenants': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+60000","tenantId":"tenant-#5","userId":"#6"}',
    'append "#7" {"at":"+60000","plane":"platform","tenantId":"","userId":null}',
    'purge {"before":"+65000","limit":100}',
    'list {"from":"+0","to":"+0","limit":100,"tenantIds":["tenant-#2","tenant-#5",""]}'
  ],
  'count-ip.window': [
    'append "#1" {"at":"+59000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+60000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+61000","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+62000","tenantId":"tenant-#2","userId":"#9"}',
    'countByIp {"tenantId":"tenant-#2","from":"+60000","to":"+62000","topN":5}'
  ],
  'purge.limit': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+61000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+62000","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+63000","tenantId":"tenant-#2","userId":"#9"}',
    'append "#10" {"at":"+64000","tenantId":"tenant-#2","userId":"#11"}',
    'purge {"tenantId":"tenant-#2","before":"+70000","limit":2}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2"}',
    'purge {"tenantId":"tenant-#2","before":"+70000","limit":2}',
    'purge {"tenantId":"tenant-#2","before":"+70000","limit":2}',
    'purge {"tenantId":"tenant-#2","before":"+70000","limit":2}'
  ],
  'purge.limit-keeps-newer': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+61000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+70000","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+71000","tenantId":"tenant-#2","userId":"#9"}',
    'append "#10" {"at":"+72000","tenantId":"tenant-#2","userId":"#11"}',
    'purge {"tenantId":"tenant-#2","before":"+65000","limit":3}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2"}'
  ],
  'purge.returns-deleted-count': [
    'append "#1" {"at":"+60000","tenantId":"tenant-#2","userId":"#3"}',
    'append "#4" {"at":"+61000","tenantId":"tenant-#2","userId":"#5"}',
    'append "#6" {"at":"+62000","tenantId":"tenant-#2","userId":"#7"}',
    'append "#8" {"at":"+70000","tenantId":"tenant-#2","userId":"#9"}',
    'append "#10" {"at":"+71000","tenantId":"tenant-#2","userId":"#11"}',
    'purge {"tenantId":"tenant-#2","before":"+65000","limit":100}',
    'list {"from":"+0","to":"+0","limit":100,"tenantId":"tenant-#2"}'
  ]
}
