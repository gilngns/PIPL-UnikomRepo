import "dotenv/config";
import app from "./app.js";
import { syncLocalData } from "./services/publicService.js";

syncLocalData();

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
