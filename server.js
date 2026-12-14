import { PORT } from './config/env.js';
import app from './app.js';
import { startReminderSchedulers } from './services/reminderService.js';

startReminderSchedulers();

app.listen(PORT, () => {
  console.log(`Rimostage server running at http://localhost:${PORT}`);
});
