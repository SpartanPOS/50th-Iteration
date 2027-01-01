import React, { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "~/context/auth";

const NAV_LINKS: Array<{
    to: string;
    label: string;
    description: string;
    requiredPermissions?: string[];
}> = [
    { to: "/", label: "POS Register", description: "Active sales terminal & cart" },
    {
        to: "/menu-editor",
        label: "Menu Editor",
        description: "Catalog items & fixed/feature prices",
        requiredPermissions: ["items:write", "menu:write"],
    },
    {
        to: "/features",
        label: "Feature Editor",
        description: "Basic feature instances & side actions for installed modules",
        requiredPermissions: ["features:write"],
    },
];

function formatRoleLabel(roles: string[]): string {
    if (!roles || roles.length === 0) return "Operator";
    const primary = roles[0];
    return primary.charAt(0).toUpperCase() + primary.slice(1);
}

function TopbarClock() {
    const [timeText, setTimeText] = useState<string>("");

    useEffect(() => {
        const update = () => setTimeText(new Date().toLocaleTimeString());
        update();
        const timer = setInterval(update, 1000);
        return () => clearInterval(timer);
    }, []);

    return (
        <div className="text-sm sm:text-base font-medium tracking-wide text-slate-100 tabular-nums select-none">
            {timeText || "--:--:--"}
        </div>
    );
}

export default function Topbar() {
    const [menuOpen, setMenuOpen] = useState(false);
    const location = useLocation();
    const { user, lock, logout, canAll } = useAuth();

    const visibleNavLinks = NAV_LINKS.filter(
        (item) => !item.requiredPermissions || canAll(item.requiredPermissions, "any")
    );

    useEffect(() => {
        setMenuOpen(false);
    }, [location.pathname]);

    useEffect(() => {
        if (!menuOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") setMenuOpen(false);
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [menuOpen]);

    return (
        <header className="relative h-[60px] w-full bg-slate-900 border-b border-slate-800 text-slate-100 flex items-center justify-between px-4 z-40">
            {/* Left: Menu trigger + Brand */}
            <div className="flex items-center gap-3 min-w-0">
                <button
                    type="button"
                    onClick={() => setMenuOpen((prev) => !prev)}
                    aria-expanded={menuOpen}
                    aria-controls="pos-nav-drawer"
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                >
                    <span className="sr-only">Toggle navigation menu</span>
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        {menuOpen ? (
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        ) : (
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                        )}
                    </svg>
                </button>
                <Link to="/" className="flex items-center gap-2 font-semibold text-base tracking-tight text-white hover:text-indigo-200 transition">
                    <span>50th POS</span>
                </Link>
                <nav className="hidden md:flex items-center gap-1 ml-3">
                    {visibleNavLinks.map((item) => {
                        const active = location.pathname === item.to;
                        return (
                            <Link
                                key={item.to}
                                to={item.to}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                                    active
                                        ? "bg-slate-800 text-white"
                                        : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/60"
                                }`}
                            >
                                {item.label}
                            </Link>
                        );
                    })}
                </nav>
            </div>

            {/* Center: Live Clock */}
            <div className="absolute left-1/2 -translate-x-1/2 hidden sm:block">
                <TopbarClock />
            </div>

            {/* Right: Operator Pill + Lock + Logout */}
            <div className="flex items-center gap-2.5">
                {user && (
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-800 border border-slate-700/80 text-xs">
                        <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        <span className="font-medium text-slate-100">{user.username}</span>
                        <span className="text-slate-400">({formatRoleLabel(user.roles)})</span>
                    </div>
                )}

                <button
                    type="button"
                    onClick={lock}
                    title="Lock Terminal"
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-700 border border-slate-700/80 transition cursor-pointer"
                >
                    Lock
                </button>

                <button
                    type="button"
                    onClick={() => void logout()}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-100 hover:bg-rose-600/20 hover:text-rose-200 hover:border-rose-500/50 bg-slate-800 border border-slate-700 transition cursor-pointer"
                >
                    Logout
                </button>
            </div>

            {/* Slide-down / Drawer Navigation */}
            {menuOpen && (
                <>
                    <div
                        className="fixed inset-0 top-[60px] bg-slate-950/50 backdrop-blur-[1px] z-30"
                        onClick={() => setMenuOpen(false)}
                    />
                    <div
                        id="pos-nav-drawer"
                        className="fixed left-0 top-[60px] bottom-0 w-72 bg-slate-900 border-r border-slate-800 shadow-2xl p-4 z-40 flex flex-col gap-2"
                    >
                        <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400 px-2 pb-1">
                            Navigation
                        </div>
                        {visibleNavLinks.map((item) => {
                            const active = location.pathname === item.to;
                            return (
                                <Link
                                    key={item.to}
                                    to={item.to}
                                    className={`block rounded-xl px-3.5 py-3 transition border ${
                                        active
                                            ? "bg-indigo-600/20 border-indigo-500/60 text-white"
                                            : "bg-slate-800/40 border-transparent hover:bg-slate-800 text-slate-200"
                                    }`}
                                >
                                    <div className="text-sm font-semibold">{item.label}</div>
                                    <div className="text-xs text-slate-400 mt-0.5">{item.description}</div>
                                </Link>
                            );
                        })}
                    </div>
                </>
            )}
        </header>
    );
}
