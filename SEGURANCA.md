# Segurança do painel

O painel guarda conversas e dados de clientes (nome, CPF, endereço, faturas). Por padrão ele só abre no próprio computador do bot (`http://localhost:3210`). Para outros computadores do escritório usarem, ligue o acesso pela rede interna.

## Ligar o acesso pela rede interna

1. No computador do bot, crie as senhas dos atendentes em **Configurações › Atendentes**. Sem senha, ninguém entra pela rede.
2. No `.env`, coloque `PAINEL_REDE=true` e reinicie o bot.
3. Rode `liberar-painel-na-rede.bat` uma vez (pede permissão de administrador).
4. Nos outros computadores, abra o endereço que aparece na janela do bot, por exemplo `https://192.168.0.10:3443`. Na primeira vez o navegador avisa que o certificado é próprio: confirme para continuar.

## Liberar um aparelho de fora (acesso remoto)

No computador do bot, em **Configurações › Acesso remoto**, digite o IP do aparelho e de quem ele é e clique em **Liberar**. Vale na hora, sem reiniciar.

- Quem tentar entrar sem estar liberado vê o próprio IP na tela, para passar a quem libera. Esses IPs também aparecem em "Tentaram entrar e foram barrados", com o botão **Liberar**.
- Só o IP exato entra (um a um), e o login continua obrigatório.
- Os IPs ficam só em `dados/ips-liberados.json` neste computador (nunca no GitHub).
- Se o bot não estiver rodando como administrador, rode `liberar-painel-na-rede.bat` de novo depois de liberar, para o firewall do Windows aceitar os IPs novos.
- IP de internet doméstica ou de celular costuma mudar. O mais seguro para quem acessa de fora é uma VPN (por exemplo Tailscale).

Para fechar de novo: `fechar-painel-na-rede.bat` e `PAINEL_REDE=false`.

## O que protege

| Camada | Como |
|---|---|
| Criptografia | Pela rede, só HTTPS (TLS 1.2 ou mais), com certificado gerado no próprio computador. Senhas, conversas e dados de clientes não passam abertos na rede. |
| Quem pode conectar | Só IPs de rede privada (10.x, 172.16–31.x, 192.168.x). IP da internet nunca entra, mesmo que alguém abra a porta no roteador. Dá para restringir a faixas ou IPs específicos com `PAINEL_IPS`. |
| Firewall do Windows | Porta HTTPS liberada só para a sub-rede local em redes privadas; bloqueada em redes públicas. A porta 3210 (sem HTTPS) só funciona no próprio computador. |
| Login | Obrigatório pela rede. Senhas embaralhadas com scrypt e sal (nunca em texto puro). Pela rede, senha de 8+ caracteres com letras e números. |
| Senha errada | 5 erros no mesmo computador em 10 min ou 10 no mesmo usuário em 15 min: bloqueia por um tempo. Cada erro demora para responder. |
| Sessão | Cookie `HttpOnly`, `SameSite=Strict` e `Secure`. Vale só no IP em que foi feito o login, cai com 2h sem uso e no máximo em 12h. Trocar a senha derruba as sessões abertas. |
| Excesso de pedidos (DDoS na rede) | Limite de pedidos por computador (`PAINEL_LIMITE`, padrão 600 por minuto). Quem insiste fica bloqueado por 10 min. Tempo máximo para conexões lentas, limite de conexões, de tamanho dos pedidos e de conexões ao vivo por computador. |
| Ataques pelo navegador | Só aceita pedidos da própria página do painel (marca própria + origem conferida), cabeçalho Host conferido (contra DNS rebinding), cabeçalhos de proteção (CSP, sem iframes, sem envio de referência). |
| Ações sensíveis | Criar/trocar senhas, configurações, WhatsApp e acesso remoto: só **administradores** (Configurações › Atendentes). **Atendentes** só atendem e passam conversas entre os números. Sem nenhum administrador definido, essas ações ficam só no computador do bot. |
| Registro | Logins, logins recusados e IPs bloqueados ficam no log. CPFs e números aparecem mascarados no log. |
| Dados | Ficam só na pasta `dados/` do computador (nunca no GitHub), com cópia diária em `backups/`. |

Um ataque de volume de verdade (inundar a rede inteira) não se resolve só no programa: o roteador e a rede precisam aguentar. Para o painel, o limite por computador e o bloqueio temporário evitam que um computador sozinho derrube o atendimento.
