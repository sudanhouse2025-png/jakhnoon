// First-run data: one admin, the default settings, and sample broadcasters so the
// screens are not empty on a fresh database. Runs on both SQLite and Postgres.
const { hashPassword } = require('./auth');

module.exports = async function seed({ db, getSetting, setSetting }) {
  const adminCount = (await db.prepare('SELECT COUNT(*) AS c FROM admins').get()).c;
  if (adminCount === 0) {
    // no known default on a live app: production must supply the first admin password
    const hosted = !!process.env.DATABASE_URL || process.env.NODE_ENV === 'production';
    const adminPassword = process.env.JAKHNOON_ADMIN_PASSWORD || (hosted ? null : 'jakhnoon123');
    if (!adminPassword) throw new Error('JAKHNOON_ADMIN_PASSWORD must be set before the first production boot');
    await db.prepare('INSERT INTO admins(username, password_hash) VALUES(?, ?)').run('admin', hashPassword(adminPassword));
  }
  // Recovery path: an admin who forgot the password sets a new JAKHNOON_ADMIN_PASSWORD
  // and JAKHNOON_RESET_ADMIN=1, redeploys, then removes the reset flag. Without the flag
  // the variable only ever applies to the first boot, which is why it alone does nothing.
  if (process.env.JAKHNOON_RESET_ADMIN === '1' && process.env.JAKHNOON_ADMIN_PASSWORD) {
    const changed = await db.prepare("UPDATE admins SET password_hash = ? WHERE username = 'admin'").run(hashPassword(process.env.JAKHNOON_ADMIN_PASSWORD));
    if (changed.changes) console.log('admin password reset from JAKHNOON_ADMIN_PASSWORD; remove JAKHNOON_RESET_ADMIN now');
  }

  if (!await getSetting('payment_flow')) await setSetting('payment_flow', 'confirm_then_pay');
  if (!await getSetting('currency')) await setSetting('currency', 'SDG');
  // chat content is kept a week unless the admin changes it in the panel
  if (!await getSetting('retention_days')) await setSetting('retention_days', 7);
  // set from the admin panel; empty means no WhatsApp button is shown
  // الدعم: رقم صاحب التطبيق، يظهر في زرار «الدعم» جوه التطبيق. قابل للتغيير من الإعدادات.
  if (await getSetting('support_phone') === undefined || await getSetting('support_phone') === null) await setSetting('support_phone', '0994857753');
  // واتساب التطبيق: نفس رقم صاحب التطبيق. الباقي فاضي لحد ما يحط لينكاته.
  if (await getSetting('social_whatsapp') === undefined || await getSetting('social_whatsapp') === null) await setSetting('social_whatsapp', 'https://wa.me/249994857753');
  if (!await getSetting('transfer_name')) await setSetting('transfer_name', 'جخنون — تجريبي');
  if (!await getSetting('transfer_number')) await setSetting('transfer_number', '0100 0000 0000');
  if (!await getSetting('transfer_note')) await setSetting('transfer_note', 'رقم تجريبي، بدّله من الإعدادات.');
  if (!await getSetting('transfer_methods')) {
    await setSetting('transfer_methods', JSON.stringify([
      { id: 'bankak', name: 'بنكك', number: '0000 0000 0000', note: 'تجريبي — بدّله من الإعدادات' },
      { id: 'wallet', name: 'محفظة موبايل', number: '0000 0000 0000', note: 'تجريبي — بدّله من الإعدادات' }
    ]));
  }

  // Advertising profiles: they sit in the customer list so the app does not open empty,
  // and they are marked display_only so nobody can chat, pay or call them. These are
  // seeded on the live app too, unlike the demo accounts below.
  const adCount = (await db.prepare('SELECT COUNT(*) AS c FROM broadcasters WHERE display_only = 1').get()).c;
  if (adCount === 0) {
    // neutral, work-focused profiles only: the owner rejected anything that reads
    // personal or suggestive on his brand
    const ads = [
      ['سلمى', 'واثقة وضحوكة وبتعرف تجيب آخر الكلام. مكالمة فيديو معاها بتغيّر مودك وبتخليك تحس إنك مميز.', 1],
      ['نوال', 'خفيفة ودلوعة وجريئة في الكلام. بتفرفشك وبتحكي ليك حكاوي تخليك ما عايز تقفل المكالمة.', 1],
      ['رحاب', 'صوت دافي وشخصية قوية. بتسمعك وبتفهمك، وبتخليك تنسى هموم اليوم في مكالمة خفيفة.', 1],
      ['هبة', 'طاقة وضحك وتحدي. بتشجعك، وبتغازلك بكلمة حلوة تخليك مبتسم باقي اليوم.', 0]
    ];
    const insertAd = db.prepare('INSERT INTO broadcasters(name, phone, password_hash, bio, active, display_only, price_per_minute) VALUES(?, ?, ?, ?, ?, 1, 0)');
    let n = 0;
    for (const [name, bio, active] of ads) {
      n += 1;
      await insertAd.run(name, `display-${n}`, hashPassword(`ad-${n}-${Math.random().toString(36).slice(2)}`), bio, active);
    }
  }

  // Sample broadcasters and a demo customer are for development only: a live app
  // must not open with four fake accounts whose password is 123456.
  const hosted = !!process.env.DATABASE_URL || process.env.NODE_ENV === 'production';
  if (process.env.SEED_SAMPLES === '1' || !hosted) {
    const bcCount = (await db.prepare('SELECT COUNT(*) AS c FROM broadcasters WHERE display_only = 0').get()).c;
    if (bcCount === 0) {
      const rows = [
        ['نعمات', '0912000001', 'خريجة إعلام جامعة الخرطوم، خبرة ٣ سنين في البث الصوتي. بحب الكلام الهادي والمقابلات، وبسمع أكتر ما بحكي. بقدم جلسات استماع ومشورة بسيطة.', 1, 1500],
        ['سارة', '0912000002', 'طالبة طب في السنة الرابعة، متطوعة في دعم نفسي للشباب. بقدم جلسات فضفضة بالعربي السوداني، وبحب القهوة والكتب.', 1, 1200],
        ['محمد', '0912000003', 'مهندس صوت ومذيع سابق في راديو محلي. بعمل جلسات نقاش عن السفر والغربة والحياة برة السودان.', 0, 1800],
        ['ريم', '0912000004', 'مدرّسة لغة إنجليزية، بتكلم عربي وإنجليزي. جلسات محادثة بالإنجليزي للمبتدئين ومراجعة سريعة قبل المقابلات.', 1, 2000]
      ];
      const insert = db.prepare('INSERT INTO broadcasters(name, phone, password_hash, bio, active, price_per_minute) VALUES(?, ?, ?, ?, ?, ?)');
      const pkg = db.prepare('INSERT INTO broadcaster_packages(broadcaster_id, minutes, price) VALUES(?, ?, ?)');
      for (const [name, phone, bio, active, price] of rows) {
        const info = await insert.run(name, phone, hashPassword('123456'), bio, active, price);
        const id = Number(info.lastInsertRowid);
        await pkg.run(id, 15, 30000);
        await pkg.run(id, 30, 50000);
      }
    }

    const custCount = (await db.prepare('SELECT COUNT(*) AS c FROM customers').get()).c;
    if (custCount === 0) {
      await db.prepare('INSERT INTO customers(name, phone, password_hash) VALUES(?, ?, ?)').run('مازن', '0999000001', hashPassword('123456'));
    }
  }
};
