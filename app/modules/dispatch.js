export function render() {
    return `
        <section class="screen">
            <div>
                <p class="kicker">Pickup</p>
                <h2>Route board</h2>
                <p class="empty">Dispatch is in pilot mode. This screen shows what a resident should understand before requesting a pickup.</p>
            </div>
            <article class="panel">
                <p class="label">Next action</p>
                <h3>Build a collection above minimum.</h3>
                <p>Metal, copper, wire, batteries, electronics, appliances, and higher-value materials can trigger a pickup when the load is worth moving.</p>
            </article>
            <ul class="timeline">
                <li class="done"><span>Identify material</span><b>ready</b></li>
                <li><span>Create collection</span><b>waiting</b></li>
                <li><span>Request pickup</span><b>locked</b></li>
                <li><span>Driver verifies</span><b>locked</b></li>
            </ul>
        </section>
    `;
}
