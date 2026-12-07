import React from 'react';
import {Activity, FileText, CheckCircle2, Clock, ChevronRight} from 'lucide-react';
import {SERVICE_PACKAGES} from './packages.jsx';

export default function Storefront({onSelect: handleSelectPackageForIntake, onSample: setSelectedSamplePkg, children}) {
  return (

        <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-12">
          {/* Hero Value Banner */}
          <section className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 border border-slate-800 p-6 sm:p-8 shadow-xl">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
              <div className="max-w-3xl space-y-3">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs font-medium">
                  <Activity className="w-3.5 h-3.5" />
                  Ocala &amp; Central Florida Commercial Technical &amp; Diligence Desk
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold break-words text-white tracking-tight">
                  Fixed-Price Technical Rescue, Primary-Source Corporate Intelligence &amp; Automation Repair
                </h2>
                <p className="text-slate-300 text-sm sm:text-base leading-relaxed">
                  Clearly scoped commercial services from Ocala Asset Security. Every engagement includes explicit exclusions, written acceptance criteria, and primary-source verification — billed strictly after written Scope Quote Approval via verified manual invoice.
                </p>
              </div>
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 lg:w-80 shrink-0 space-y-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Transparent Fulfillment Protocol
                </div>
                <ol className="text-xs text-slate-300 space-y-1.5">
                  <li className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-slate-800 text-cyan-300 font-mono flex items-center justify-center text-[11px]">
                      1
                    </span>
                    Submit Scoped Intake &amp; Evidence URL
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-slate-800 text-cyan-300 font-mono flex items-center justify-center text-[11px]">
                      2
                    </span>
                    Approve Fixed-Price Scope Quote
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-slate-800 text-amber-300 font-mono flex items-center justify-center text-[11px]">
                      3
                    </span>
                    Settle Manual Verified Invoice
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-slate-800 text-emerald-300 font-mono flex items-center justify-center text-[11px]">
                      4
                    </span>
                    Verified Execution &amp; Written Report
                  </li>
                </ol>
              </div>
            </div>
          </section>

          {/* 3 Commercial Service Package Cards */}
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
              <div>
                <h3 className="text-xl font-bold text-white">Commercial Service Packages</h3>
                <p className="text-sm text-slate-400">
                  Inspect scope boundaries, strict exclusions, acceptance criteria, and illustrative sample deliverables before requesting a quote.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                {SERVICE_PACKAGES.length} Active Fixed-Scope SKUs | Manual Invoicing
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
              {SERVICE_PACKAGES.map((pkg) => {
                const IconComponent = pkg.icon;
                return (
                  <div
                    key={pkg.sku}
                    className="rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-slate-700 transition flex flex-col justify-between p-6 shadow-lg"
                  >
                    <div className="space-y-5">
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <span className="inline-block font-mono text-[11px] px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300">
                            {pkg.sku}
                          </span>
                          <h4 className="text-xl font-bold text-white">{pkg.name}</h4>
                        </div>
                        <div className="text-right">
                          <div className="text-2xl font-extrabold text-white font-mono">
                            ${pkg.price}
                          </div>
                          <div className="text-[11px] text-slate-400">Fixed Scope</div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 text-xs text-cyan-300 bg-cyan-950/40 border border-cyan-500/20 px-3 py-1.5 rounded-lg">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>Delivery SLA: {pkg.sla} after verified invoice</span>
                      </div>

                      <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                        {pkg.tagline}
                      </p>

                      {/* Included Scope */}
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                          Included Scope
                        </div>
                        <ul className="space-y-1.5 text-xs text-slate-200">
                          {pkg.scope.map((item, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Exclusions */}
                      <div className="pt-3 border-t border-slate-800/80">
                        <div className="text-xs font-semibold uppercase tracking-wider text-amber-400/90 mb-1.5">
                          Explicit Exclusions
                        </div>
                        <ul className="space-y-1 text-xs text-slate-400">
                          {pkg.exclusions.map((ex, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="text-amber-400 font-bold">•</span>
                              <span>{ex}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Intake Requirements */}
                      <div className="pt-3 border-t border-slate-800/80">
                        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Intake Requirements
                        </div>
                        <ul className="space-y-1 text-xs text-slate-400">
                          {pkg.intakeRequirements.map((req, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <ChevronRight className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                              <span>{req}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Acceptance Criteria */}
                      <div className="pt-3 border-t border-slate-800/80">
                        <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400/90 mb-1.5">
                          Acceptance Criteria
                        </div>
                        <ul className="space-y-1 text-xs text-slate-300">
                          {pkg.acceptanceCriteria.map((ac, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="font-mono text-[11px] text-emerald-400">
                                [{idx + 1}]
                              </span>
                              <span>{ac}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Card Action Buttons */}
                    <div className="mt-6 pt-4 border-t border-slate-800 space-y-2.5">
                      <button
                        type="button"
                        onClick={() => setSelectedSamplePkg(pkg)}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs sm:text-sm font-medium transition"
                      >
                        <FileText className="w-4 h-4 text-cyan-400" />
                        View Illustrative Sample
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectPackageForIntake(pkg.sku)}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs sm:text-sm font-semibold shadow-md shadow-cyan-950/50 transition"
                      >
                        <IconComponent className="w-4 h-4" />
                        Start Intake &amp; Request Quote (${pkg.price})
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        {children}
        </main>
  );
}
