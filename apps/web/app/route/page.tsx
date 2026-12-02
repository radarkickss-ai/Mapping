'use client';
import { RouteDetail } from '@/components/RouteDetail';
import { useRoute } from '@/lib/store';

export default function ActiveRoutePage() {
  return <RouteDetail route={useRoute()} />;
}
