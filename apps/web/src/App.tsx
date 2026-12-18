import { Route, Routes } from "react-router";
import Groups from "./screens/Groups";
import Group from "./screens/Group";
import NewExpense from "./screens/NewExpense";
import Settings from "./screens/Settings";

export default function App() {
  return (
    <div className="mx-auto min-h-full max-w-md bg-paper">
      <Routes>
        <Route path="/" element={<Groups />} />
        <Route path="/g/:id" element={<Group />} />
        <Route path="/g/:id/neu" element={<NewExpense />} />
        <Route path="/einstellungen" element={<Settings />} />
        <Route path="*" element={<Groups />} />
      </Routes>
    </div>
  );
}
