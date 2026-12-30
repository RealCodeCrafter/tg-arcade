import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { isAllowedOrigin } from './cors';
import { json } from 'express';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.use(json({ limit: '1mb' }));
  app.use(helmet());
  app.enableCors({
    origin: (origin: string | undefined, callback: (error: Error | null, allowed: boolean) => void) => callback(null, isAllowedOrigin(origin)),
    credentials: true,
  });
  app.setGlobalPrefix('');
  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
bootstrap();
