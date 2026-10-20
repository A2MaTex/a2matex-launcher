import { Link } from "react-router-dom";
import styles from "./Header.module.css";
import logo from "@/assets/logo.svg";
import { BiMinus, BiSquare, BiX } from "react-icons/bi";

const Header = ({ user }) => {
  const minimize = () => window.electronWindow.minimize();
  const maximize = () => window.electronWindow.toggleMaximize();
  const close = () => window.electronWindow.close();

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        {/* Left: logo + nav */}
        <div className={styles.left} onDoubleClick={maximize}>
          <Link to="/" className={styles.logo} aria-label="A2MaTeX home">
            <img
              src={logo}
              alt="A2MaTeX Logo"
              className="logo-svg"
              height="16px"
            />
            <span className={styles.logoText}>A2MaTeX</span>
          </Link>
          <span className={styles.release}>v2.4.8-release</span>
        </div>

        {/* Right: search + credits + avatar */}
        <div className={styles.right}>
          <div className={styles.userBox}>
            {!!user && (
              <>
                <Link
                  to="/profile"
                  className={styles.avatar}
                  aria-label="Profile"
                >
                  <img
                    className={styles.avatarImg}
                    src="https://pics.craiyon.com/2023-10-26/7ce97018ba5743f3ab110dda611f7e5b.webp"
                  />
                </Link>

                <div className={styles.userBox}>
                  <span className={styles.usernameText}>
                    {user?.fullName || "Lily House"}
                  </span>
                </div>
              </>
            )}
          </div>

          <div className={styles.controlBar} aria-label="Main navigation">
            <button
              className={styles.controlButton}
              styles="color: white"
              onClick={minimize}
              aria-label="Minimize"
            >
              <BiMinus size={16} />
            </button>

            <button
              className={styles.controlButton}
              styles="color: white"
              onClick={maximize}
              aria-label="Maximize"
            >
              <BiSquare size={14} />
            </button>

            <button
              className={styles.controlButton}
              styles="color: white"
              onClick={close}
              aria-label="Close"
            >
              <BiX size={17} />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};

export default Header;
