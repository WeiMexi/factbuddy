import { useLayoutEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { LandingPage } from './landing/LandingPage';
import { ReviewPage } from './review/ReviewPage';

export function App() {
  const { pathname } = useLocation();
  useLayoutEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [pathname]);
  return <Routes>
    <Route path="/" element={<LandingPage/>}/>
    <Route path="/app" element={<ReviewPage/>}/>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes>;
}
