import env from '@next/env';
import pg from 'pg';

env.loadEnvConfig(process.cwd());
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not configured');
  process.exitCode = 1;
} else {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const result = await client.query("SELECT to_regclass('public.registration_jobs') AS jobs, to_regclass('public.registration_previews') AS previews, to_regclass('public.registration_job_items') AS items, to_regclass('public.audit_events') AS audit");
    if (Object.values(result.rows[0]).some((table) => !table)) {
      console.error('Database connection succeeded, but the Stage 3 schema is missing. Run npm run db:migrate.');
      process.exitCode = 1;
    } else {
      const jobs = await client.query('SELECT count(*)::integer AS count FROM registration_jobs');
      console.log(`Database and Stage 3 schema are ready. Registration jobs: ${jobs.rows[0].count}.`);
    }
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'UNKNOWN';
    console.error(`Database check failed (${code}). Check DATABASE_URL, network access, and PostgreSQL status.`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
