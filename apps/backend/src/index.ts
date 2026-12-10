import express, { Request, Response } from 'express';
import cors from 'cors';
import obtenerConfig from './config/configLoader';

const config = obtenerConfig();

const app = express();

const puerto = process.env.PORT || config.server.port;

app.use(cors());
app.use(express.json());

app.get('/prueba', (req: Request, res: Response) => {
    res.send('¡Hola Mundo! Backend con TypeScript y SQLite funcionando');
});

// Rutas
import rutasAuth from './routes/authRoutes';
import rutasProyectos from './routes/projectRoutes';
import rutasRoles from './routes/roleRoutes';
import rutasUsuarios from './routes/userRoutes';
import rutasTareas from './routes/taskRoutes';
import rutasGrupos from './routes/groupRoutes';
import rutasEstatusTareas from './routes/taskStatusRoutes';
import rutasAgent from './routes/agentRoutes';
import { inicializarTablas } from './config/database/init';
import { cleanupOldSessions } from './services/agent/history/HistoryStore';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './config/swagger';

// Inicializar tablas; después, limpieza best-effort de sesiones del agente
// con más de 30 días (nunca bloquea ni rompe el arranque si falla).
inicializarTablas()
    .then(() =>
        cleanupOldSessions(30).catch((error) =>
            console.error('No se pudo limpiar sesiones antiguas del agente:', error)
        )
    )
    .catch(console.error);

// Documentación Swagger
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// Middleware de API Key Global
import { verificarApiKey } from './middleware/apiKeyMiddleware';
app.use('/api', verificarApiKey);

// Rutas API
app.use('/api/auth', rutasAuth);
app.use('/api/projects', rutasProyectos);
app.use('/api/roles', rutasRoles);
app.use('/api/users', rutasUsuarios);
app.use('/api/tasks', rutasTareas);
app.use('/api/groups', rutasGrupos);
app.use('/api/task-statuses', rutasEstatusTareas);
app.use('/api/agent', rutasAgent);

app.listen(puerto, () => {
    console.log(`Servidor escuchando en http://localhost:${puerto}`);
});

