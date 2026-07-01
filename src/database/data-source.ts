// Load .env before reading process.env, so `migration:*` CLI and the app on the
// host both honour a custom .env. In Docker, env is injected directly and the
// missing .env is simply ignored.
import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import configuration from '../config/configuration';

const cfg = configuration();

export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  host: cfg.db.host,
  port: cfg.db.port,
  username: cfg.db.username,
  password: cfg.db.password,
  database: cfg.db.database,
  // Never true in prod; migrations are the source of truth.
  synchronize: cfg.db.synchronize,
  logging: cfg.db.logging,
  entities: [__dirname + '/../**/*.entity.{ts,js}'],
  migrations: [__dirname + '/migrations/*.{ts,js}'],
  migrationsTableName: 'typeorm_migrations',
};

// Used by the TypeORM CLI (migration:generate/run/revert).
const dataSource = new DataSource(dataSourceOptions);
export default dataSource;
