// Payment links: a public page (/pay/<token>) where a workspace owner pays an invoice without signing in.
// "custom" invoices are one-off amounts set by the platform admin (setup fee, extra service...): paying one
// does not change the plan.
export async function up(knex) {
  await knex.schema.alterTable('invoices', (t) => {
    t.string('pay_token', 48).nullable().unique();
    t.boolean('custom').notNullable().defaultTo(false);
  });
}

export async function down(knex) {
  await knex.schema.alterTable('invoices', (t) => {
    t.dropUnique(['pay_token']);
    t.dropColumn('pay_token');
    t.dropColumn('custom');
  });
}
