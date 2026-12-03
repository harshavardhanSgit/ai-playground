
import {
    Injectable,
    OnModuleDestroy,
    OnModuleInit,
} from '@nestjs/common';
import { Pool, QueryResult, QueryResultRow } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
    private pool: Pool;

    constructor() {
        this.pool = new Pool({
            host: 'localhost',
            port: 5433,
            user: 'ai_user',
            password: 'ai_password',
            database: 'ai_playground',
        });
    }

    async onModuleInit() {
        await this.pool.query('SELECT 1');
        console.log('PostgreSQL connected successfully');
    }


    async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        params?: unknown[],
    ): Promise<QueryResult<T>> {
        return this.pool.query<T>(text, params);
    }


    async onModuleDestroy() {
        await this.pool.end();
    }
}
