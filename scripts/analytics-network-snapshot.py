"""Rebuild optional network labels for review. Never pass visitor IPs to RIPEstat."""
import ipaddress
import json
from pathlib import Path
from urllib.request import urlopen

NETWORKS = {
    216025: ('vpn', 'Mullvad'),
    209103: ('vpn', 'Proton VPN'),
    39832: ('proxy', 'Opera'),
    7552: ('client', 'Viettel'),
    45899: ('client', 'VNPT'),
    18403: ('client', 'FPT Telecom'),
    131429: ('client', 'MobiFone'),
}


def summarize(data):
    # Exclude withdrawn announcements. Collapse only adjacent complete networks.
    current = data['query_endtime']
    nets = {ipaddress.ip_network(entry['prefix']) for entry in data['prefixes']
            if any(interval['endtime'] == current for interval in entry['timelines'])}
    if not nets or any(not net.is_global or net.prefixlen < (8 if net.version == 4 else 16) for net in nets):
        raise ValueError('unexpected announced prefixes')
    return [str(cidr) for version in (4, 6)
            for cidr in ipaddress.collapse_addresses(n for n in nets if n.version == version)]


def main():
    result = []
    for asn, (kind, name) in NETWORKS.items():
        url = f'https://stat.ripe.net/data/announced-prefixes/data.json?resource=AS{asn}'
        with urlopen(url, timeout=30) as response:
            data = json.loads(response.read(8 * 1024 * 1024))['data']
        if str(data['resource']).removeprefix('AS') != str(asn):
            raise ValueError('unexpected ASN')
        result.append(dict(kind=kind, provider=name, asn=asn, asOf=data['query_endtime'][:10], cidrs=summarize(data)))
    path = Path(__file__).resolve().parents[1] / 'services' / 'analyticsNetworks.json'
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
