import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ENTITIES } from './entities';
import { WorkspaceService } from './common/workspace.service';
import { SettingsService } from './settings/settings.service';
import { HealthService } from './settings/health.service';
import { SettingsController } from './settings/settings.controller';
import { JobsService } from './pipeline/jobs.service';
import { ProjectsService } from './projects/projects.service';
import { ProjectsController } from './projects/projects.controller';
import { JobsController } from './projects/jobs.controller';
import { TimelineController } from './projects/timeline.controller';
import { UsageService } from './usage/usage.service';
import { UsageController } from './usage/usage.controller';
import { StudioService } from './studio/studio.service';
import { StudioController } from './studio/studio.controller';
import { SpeechController } from './speech/speech.controller';

const workspace = new WorkspaceService();

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'better-sqlite3',
      database: workspace.dbPath,
      entities: ENTITIES,
      // Single-user local app: the schema is derived from the entities on startup.
      synchronize: true,
      prepareDatabase: (db: { pragma: (s: string) => unknown }) => {
        db.pragma('journal_mode = WAL');
        db.pragma('foreign_keys = ON');
      },
    }),
    TypeOrmModule.forFeature(ENTITIES),
  ],
  controllers: [SettingsController, ProjectsController, JobsController, TimelineController, UsageController, StudioController, SpeechController],
  providers: [{ provide: WorkspaceService, useValue: workspace }, SettingsService, HealthService, JobsService, ProjectsService, UsageService, StudioService],
})
export class AppModule {}
