import {Link} from "react-router";
import {usePuterStore} from "~/lib/puter";

const Navbar = () => {
    const { auth } = usePuterStore();

    return (
        <nav className="navbar">
            <Link to="/">
                <p className="text-2xl font-bold text-gradient">ResumeIQ</p>
            </Link>
            <div className="flex items-center gap-2 sm:gap-3">
                <Link to="/faq" className="navbar-faq-link" aria-label="Frequently asked questions" title="Frequently asked questions">
                    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="navbar-faq-icon">
                        <circle cx="10" cy="10" r="7.25" stroke="currentColor" strokeWidth="1.5" />
                        <path d="M7.9 7.6a2.15 2.15 0 1 1 3.15 1.9c-.72.38-1.05.82-1.05 1.6M10 14.1h.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                    <span className="navbar-faq-label">FAQ</span>
                </Link>
                <Link to="/upload" className="navbar-upload-button">
                    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4 shrink-0">
                        <path d="M10 12.75V3.5m0 0L6.5 7m3.5-3.5L13.5 7M4 12.5v3A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5v-3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span>Upload Resume</span>
                </Link>
                {auth.isAuthenticated && auth.user && (
                    <button
                        type="button"
                        aria-label="Log out"
                        title="Log out"
                        onClick={() => auth.signOut()}
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-rose-200 bg-white px-3 py-2 text-sm font-semibold text-rose-700 shadow-sm transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2"
                    >
                        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4"><path d="M8 3.5H4.5v13H8m3-3 3.5-3.5L11 6.5M7 10h7.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
                        <span>Log out</span>
                    </button>
                )}
            </div>
        </nav>
    )
}

export default Navbar
