// Live chat from the website ("Talk to sales"): visitors write from the site, the platform admin replies
// from the super admin dashboard.
export async function up(knex) {
  await knex.schema.createTable('support_chats', (t) => {
    t.increments('id');
    t.string('token', 48).notNullable().unique(); // kept in the visitor's browser
    t.string('name', 120).notNullable();
    t.string('contact', 160); // WhatsApp number or email
    t.string('lang', 5).notNullable().defaultTo('en');
    t.string('page', 300);
    t.string('status', 12).notNullable().defaultTo('open'); // open | closed
    t.integer('unread_admin').notNullable().defaultTo(0);
    t.bigInteger('visitor_seen_at');
    t.bigInteger('last_message_at').notNullable();
    t.bigInteger('created_at').notNullable();
    t.index(['status', 'last_message_at']);
  });
  await knex.schema.createTable('support_messages', (t) => {
    t.increments('id');
    t.integer('chat_id').unsigned().notNullable().references('support_chats.id').onDelete('CASCADE');
    t.string('sender', 10).notNullable(); // visitor | admin
    t.integer('user_id').unsigned().nullable(); // the admin who replied
    t.text('body').notNullable();
    t.bigInteger('created_at').notNullable();
    t.index(['chat_id', 'id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('support_messages');
  await knex.schema.dropTableIfExists('support_chats');
}
