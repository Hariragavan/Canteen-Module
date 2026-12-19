import React from 'react';

interface SectionSkeletonProps {
  label?: string;
}

export const SectionSkeleton: React.FC<SectionSkeletonProps> = ({ label = 'Loading...' }) => {
  return (
    <div className="w-full space-y-4 animate-pulse py-2" aria-label={label}>
      <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-4">
        <div className="space-y-2 w-1/2">
          <div className="h-4 bg-slate-200 rounded-lg w-2/3" />
          <div className="h-3 bg-slate-200/80 rounded-lg w-1/2" />
        </div>
        <div className="h-8 w-28 bg-slate-200 rounded-xl" />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
            <div className="h-3 bg-slate-200 rounded w-1/2" />
            <div className="h-7 bg-slate-200 rounded-lg w-2/3" />
            <div className="h-2.5 bg-slate-100 rounded w-1/3" />
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="h-4 bg-slate-200 rounded w-40" />
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-9 bg-slate-100 rounded-xl w-full" />
        ))}
      </div>
    </div>
  );
};
