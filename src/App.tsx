import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AppShell } from './components/shell/AppShell';
import { Music } from './pages/Music';
import { Camera } from './pages/Camera';
import { More } from './pages/More';
import { Rules } from './pages/Rules';
import { Remote } from './pages/Remote';
import { Dashboard } from './pages/Dashboard';
import { KitchenShell } from './pages/Kitchen';
import { Lights } from './pages/Lights';
import { Climate } from './pages/Climate';
import { Outdoor } from './pages/Outdoor';
import { OutdoorNight } from './pages/OutdoorNight';
import { HouseTalkSettings } from './pages/HouseTalkSettings';
import { Settings } from './pages/Settings';
import { WidgetSettings } from './pages/WidgetSettings';
import { CooperSettings } from './pages/CooperSettings';
import { Sensors } from './pages/Sensors';
import { Speakers } from './pages/Speakers';
import { WakewordRecorder } from './pages/WakewordRecorder';
import { MyDay } from './pages/MyDay';
import { Advent } from './pages/Advent';
import { Outings } from './pages/Outings';
import { NosSorties } from './pages/NosSorties';

// three.js est lourd : chargé seulement quand on ouvre la maquette
const House3D = lazy(() => import('./pages/House3D'));

function App() {
    return (
        <Router>
            <Routes>
                {/* Écran du Nest Hub de la cuisine : sans rail ni barre d'agent */}
                <Route path="/cuisine" element={<KitchenShell />} />
                <Route element={<AppShell />}>
                    <Route path="/" element={<Dashboard />} />
                    <Route path="/journee" element={<MyDay />} />
                    <Route path="/sorties" element={<Outings />} />
                    <Route path="/nos-sorties" element={<NosSorties />} />
                    <Route path="/avent" element={<Advent />} />
                    <Route path="/lights" element={<Lights />} />
                    <Route path="/maison" element={<Suspense fallback={null}><House3D /></Suspense>} />
                    <Route path="/climate" element={<Climate />} />
                    <Route path="/dehors" element={<Outdoor />} />
                    <Route path="/dehors/nuit" element={<OutdoorNight />} />
                    <Route path="/climate/weather" element={<Navigate to="/dehors" replace />} />
                    <Route path="/music" element={<Music />} />
                    <Route path="/camera" element={<Camera />} />
                    <Route path="/plus" element={<More />} />
                    <Route path="/agent" element={<Navigate to="/" replace />} />
                    <Route path="/settings" element={<Settings />} />
                    <Route path="/settings/widgets" element={<WidgetSettings />} />
                    <Route path="/settings/cooper" element={<CooperSettings />} />
                    <Route path="/settings/maison-te-dit" element={<HouseTalkSettings />} />
                    <Route path="/sensors" element={<Sensors />} />
                    <Route path="/speakers" element={<Speakers />} />
                    <Route path="/rules" element={<Rules />} />
                    <Route path="/google-home" element={<Navigate to="/sensors" replace />} />
                    <Route path="/remote" element={<Remote />} />
                    <Route path="/wakeword" element={<WakewordRecorder />} />
                </Route>
            </Routes>
        </Router>
    );
}

export default App;
