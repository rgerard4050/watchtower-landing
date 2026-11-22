export function render() {
    return `
        <section class="screen">
            <div>
                <p class="kicker">Wallet</p>
                <h2>WTWR account</h2>
                <p class="empty">Demo wallet only. Credits shown here are placeholders until live settlement is approved.</p>
            </div>
            <div class="grid">
                <div class="metric"><span>Available</span><strong>0</strong></div>
                <div class="metric"><span>Pending</span><strong>0</strong></div>
            </div>
            <article class="panel">
                <p class="label">Status</p>
                <h3>No live payments yet.</h3>
                <p>Cash App and Stripe can be used for business pilot payments, but resident rewards need verified material records before any real redemption flow goes live.</p>
            </article>
        </section>
    `;
}
