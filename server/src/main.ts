import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { isAllowedOrigin } from './cors';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(helmet());
  app.enableCors({
    origin: (origin: string | undefined, callback: (error: Error | null, allowed: boolean) => void) => callback(null, isAllowedOrigin(origin)),
    credentials: true,
  });
  app.setGlobalPrefix('');
  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
bootstrap();
