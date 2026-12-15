import React from 'react';

interface SkeletonProps {
  className?: string;
}

export const SkeletonBlock: React.FC<SkeletonProps> = ({ className = 'h-4 w-full' }) => (
  <div
    className={`animate-pulse rounded-xl bg-surface-2 ${className}`}
    aria-hidden="true"
  />
);

export const DashboardSkeleton: React.FC = () => (
  <div className="space-y-6">
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[0, 1, 2, 3].map((idx) => (
        <div
          key={idx}
          className="rounded-3xl border border-border bg-surface p-5 space-y-4 gema-card-shadow"
        >
          <SkeletonBlock className="h-11 w-11 rounded-2xl" />
          <SkeletonBlock className="h-3 w-28" />
          <SkeletonBlock className="h-7 w-36" />
        </div>
      ))}
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <div className="lg:col-span-2 rounded-3xl border border-border bg-surface p-6 h-72 space-y-4 gema-card-shadow">
        <SkeletonBlock className="h-5 w-48" />
        <SkeletonBlock className="h-44 w-full rounded-2xl" />
      </div>
      <div className="rounded-3xl border border-border bg-surface p-6 h-72 space-y-4 gema-card-shadow">
        <SkeletonBlock className="h-5 w-36" />
        <SkeletonBlock className="h-44 w-44 rounded-full mx-auto" />
      </div>
    </div>
  </div>
);
