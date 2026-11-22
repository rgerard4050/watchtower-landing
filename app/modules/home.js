export function render() {
    return `
        <section class="screen">
            <div class="hero">
                <p class="kicker">Field app</p>
                <h2>Scan it. Price it. Move it.</h2>
                <p>Watchtower turns loose material into a tracked asset with a next action. This is the mobile work surface, not the pitch deck.</p>
            </div>

            <div class="actions">
                <button class="primary" onclick="location.hash='scanner'">Start Scan</button>
                <a class="secondary" href="/scanner.html?demo=1">Open Full Demo Lifecycle</a>
            </div>

            <div class="grid">
                <div class="metric"><span>Current collection</span><strong>$0.00</strong></div>
                <div class="metric"><span>Items recorded</span><strong>0</strong></div>
                <div class="metric"><span>Pickup status</span><strong>Idle</strong></div>
                <div class="metric"><span>Wallet</span><strong>Demo</strong></div>
            </div>

            <article class="panel">
                <p class="kicker">Compass</p>
                <h3>The app leads with action.</h3>
                <p>Home, scanner, marketplace, pickup, wallet. The landing page can explain the network. The app should move material.</p>
            </article>
        </section>
    `;
}
