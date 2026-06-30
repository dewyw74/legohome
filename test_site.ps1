$cfClearance = 'FOJIE0zOkeMidaaLQJ3oBJLIAEE66xK1CrKqZNVT.Pw-1782172982-1.2.1.1-HLFrYb11xlMNmc.bnXPwWOYO2KI9y8VY8.7uaU3JVSue_HuSfeFasNfD8qv7j5bN27m1zc32UON.qii_EB3EEqkQsX7SGumL26sWpqT00M5CI69pQBU_f43U4kgL4Jska.bFMdoACk92m1kngRUxB6Qzg5_wKJGgwvWwc9ucfRejR_8.0.U3czvSLmNUdKDKXE7bLGKZhaDeCM8uY_zkywMp0XT6WnuVmaNT5MuKS35ZU0G_RFvK6vTpEQVpT_WpiAZRzWBxYdKayD1CDzT4PWoKzEoFNSWxcXX8wt_KiFtUJbUrEChYgxAff9nKoM8JMNblKLawYFoYrRpNzu4KsMHOd9jfFKnzeXQYiEZ6dXjZuoocb4.ht_cLf45FNUc2EL8ZqMAfNO7gRlKnj7Ogr5WkSI0DXinXeM6SmLvGNfmAnYapcItXWFBx5eoAjI5J'

$headers = @{
    'User-Agent'      = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36'
    'Cookie'          = "cf_clearance=$cfClearance"
    'Accept'          = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    'Accept-Language' = 'en-US,en;q=0.5'
}

try {
    $r = Invoke-WebRequest -Uri 'https://printablebricks.com/' -Headers $headers -UseBasicParsing
    Write-Host "Status: $($r.StatusCode)"
    $links = [regex]::Matches($r.Content, 'href="([^"]+)"') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
    Write-Host "Total links: $($links.Count)"
    $links | Where-Object { $_ -notmatch '^#|^mailto|^javascript' } | Select-Object -First 80
} catch {
    Write-Host "ERROR: $_"
}
