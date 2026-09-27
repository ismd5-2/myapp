"use strict";
let csrf_token = window.csrfToken = $("meta[name=csrf-token]").attr("content");
let encryptKey = csrf_token.slice(0, 32);
let runtimeConfig = {...config};

let App = (function() {
    function buildUrl(r,e){function a(r){return null===r?"":encodeURIComponent(String(r).trim())}let s=r,t=[],i=e&&e.lowerCase;if(e){if(e.path){s&&s.endsWith("/")&&(s=s.slice(0,-1));let u=String(e.path).trim();i&&(u=u.toLowerCase()),s+=u.startsWith("/")?u:"/"+u}if(e.queryParams){for(let l in e.queryParams)if(e.queryParams.hasOwnProperty(l)&&void 0!==e.queryParams[l]){if(e.disableCSV&&Array.isArray(e.queryParams[l])&&e.queryParams[l].length)for(let h=0;h<e.queryParams[l].length;h++){let m=e.queryParams[l][h];t.push(l+"="+a(m))}else{let n=i?e.queryParams[l].toLowerCase():e.queryParams[l];t.push(l+"="+a(n))}}t.length>0&&(s+="?"+t.join("&"))}e.hash&&(s+=i?"#"+String(e.hash).trim().toLowerCase():"#"+String(e.hash).trim())}return s}
    const getAuthPublicKey = callback => {
        $.ajax({
            url: '/auth/public-key',
            method: 'GET',
            dataType: 'json'
        }).done(response => {
            if (response.status) {
                const publicKey = response.publicKey;
                runtimeConfig.publicKey = publicKey;
                if (typeof callback === 'function') {
                    callback(publicKey);
                }
            } else {
                const messageError = "Error in getAuthPublicKey function!";
                console.error(messageError, response.message);
                App.toastr({status: "error", message: response.message || messageError, title: "Error"});
            }
        }).fail(error => {
            const messageError = "Server error in getAuthPublicKey function!";
            console.error(messageError, error);
            App.toastr({status: "error", message: messageError, title: "Error"});
        });
    };
    const authDecryptKey = (publicKey, callback) => {
        const encryptor = new JSEncrypt();
        encryptor.setPublicKey(publicKey);
        const aesKey = CryptoJS.lib.WordArray.random(16).toString();
        const encryptedAesKey = encryptor.encrypt(aesKey);
        $.ajax({
            url: '/auth/decrypt-key',
            method: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({ encryptedKey: encryptedAesKey }),
        }).done(response => {
            if (response.status) {
                runtimeConfig.encryptKey = aesKey;
                runtimeConfig.publicKey = publicKey;
                runtimeConfig.encryptedAesKey = encryptedAesKey;
                if (typeof callback === 'function') {
                    callback(response);
                }
            } else {
                const messageError = "Error in authDecryptKey function!";
                console.error(messageError, response.message);
                App.toastr({status: "error", message: response.message || messageError, title: "Error"});
            }
        }).fail(error => {
            const messageError = "Server error in authDecryptKey function!";
            console.error(messageError, error);
            App.toastr({status: "error", message: messageError, title: "Error"});
        });
    };
    function randomString(length = 20, number = true, special = false, str_characters = "") {
        let characters;
        if (str_characters === "") {
            characters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
            if (number) {
                characters += "0123456789";
            }
            if (special) {
                characters += "-_";
            }
        } else {
            characters = str_characters;
        }
        var size = characters.length;
        var string = '';
        for (let i = 0; i < length; i++) {
            string += characters[Math.floor((Math.random() * size))];
        }
        return string;
    }
    
    function setCookie(cname, cvalue, exdays) {
        var d = new Date();
        d.setTime(d.getTime() + (exdays * 24 * 60 * 60 * 1000));
        var expires = "expires=" + d.toUTCString();
        document.cookie = cname + "=" + cvalue + ";" + expires + ";path=/";
    }
    function refreshCsrfToken() {
        fetch('/get-csrf-token')
            .then(response => response.json())
            .then(data => {
                window.csrfToken = data.csrfToken;
            })
            .catch(error => console.error('Error fetching CSRF token:', error));
    }
    
    function getCookie(a) {
        console.log(document.cookie.length);
        var b = document.cookie.match('(^|;)\\s*' + a + '\\s*=\\s*([^;]+)');
        return b ? b.pop() : '';
    }
    function getData(path, data, callback){
        $.ajax({
            "url": buildUrl(window.location.origin, { path }),
            "method": "GET",
            "data": JSON.stringify({
                d: App.encrypt(JSON.stringify(data)), 
                k: App.getKey(), 
            }),
            "success": function(response, textStatus, jqXHR){
                var encrypted = jqXHR.getResponseHeader('encrypted');
                if (encrypted) {
                    response = JSON.parse(App.decrypt(response));
                }
                var location = jqXHR.getResponseHeader('location');
                if (location) {
                    window.location.href = location;
                    return false;
                }
                if (callback && typeof callback === 'function') {
                    callback(response, textStatus, jqXHR);
                }
            },
            "error": function(xhr, status, error) {
                console.error({message:"AJAX request failed: ", xhr , status, error});
                // Xử lý lỗi tại đây nếu cần
            }
        });
    }
    function postData(path, data, callback){
        $.ajax({
            "url": buildUrl(window.location.origin, { path }),
            "method": "POST",
            "data": JSON.stringify({
                d: App.encrypt(JSON.stringify(data)), 
                k: App.getKey(), 
            }),
            "headers": {
                "Content-type": "application/json"
            },
            "success": function(response, textStatus, jqXHR){
                var encrypted = jqXHR.getResponseHeader('encrypted');
                if (encrypted) {
                    response = JSON.parse(App.decrypt(response));
                }
                var location = jqXHR.getResponseHeader('location');
                if (location) {
                    window.location.href = location;
                    return false;
                }
                if (callback && typeof callback === 'function') {
                    callback(response, textStatus, jqXHR);
                }
            },
            "error": function(xhr, status, error) {
                console.error({message:"AJAX request failed: ", xhr , status, error});
            }
        });
    }
    function loadPage (href, a) {
        var content = $("#kt_content_container");
        App.startBar();
        
        $.ajax({
            url: buildUrl(window.location.origin, { path: "content" }),
            method: "POST",
            data: JSON.stringify({
                d: App.encrypt(JSON.stringify({href})), 
                k: App.getKey(), 
            }),
            headers: { 'Content-Type': 'application/json' },
            success: function(response, textStatus, jqXHR) {
                var encrypted = jqXHR.getResponseHeader('encrypted');
                if (encrypted) {
                    response = JSON.parse(App.decrypt(response));
                }
                var location = jqXHR.getResponseHeader('location');
                if (location) {
                    window.location.href = location;
                    return false;
                }
                content.fadeOut("fast", function() {
                    content.html(response.html || response).fadeIn("fast");
                    App.stopBar();
                });
                if (a === true) {
                    if (href == "/" || href == "home" || href == "") {
                        window.history.pushState({ state: "new" }, "", window.location.origin);
                    } else {
                        window.history.pushState({ state: "new" }, "", window.location.origin + "/" + href);
                    }
                }
                $("html, body").animate({ scrollTop: 0 }, 600);
                App.stopBar();
                $(document).ready(function() {
                    $(function() {
                        $("[data-toggle=\"tooltip\"]").tooltip();
                    });
                });
            },
            error: function(e) {
                App.toastr({ message: "Error While Loading Page", status: "error" });
                App.stopBar();
            }
        });
    }
    function loadModal(a, b, c, d){
            if (typeof a !== "undefined" && a !== "") {
                $.ajax({
                    url: buildUrl(window.location.origin, { path: "modal", queryParams: a }),
                    method: "POST",
                    data: JSON.stringify({
                        d: App.encrypt(JSON.stringify({data: b, style: c})), 
                        k: App.getKey(), 
                    }),
                    headers: { 'Content-Type': 'application/json' },
                    success: function(response, textStatus, jqXHR) {
                        var encrypted = jqXHR.getResponseHeader('encrypted');
                        if (encrypted) {
                            response = JSON.parse(App.decrypt(response));
                        }
                        var location = jqXHR.getResponseHeader('location');
                        if (location) {
                            window.location.href = location;
                            return false;
                        }
                        if (typeof d === "function") {
                            d(response);
                        }
                        
                        if (response.status) {
                            if (response.id) {
                                var modalId = response.id;
                                if ($("#modal-" + modalId).length == 0) {
                                    $("<div/>", { id: "modal-" + modalId }).appendTo("div.app-modals");
                                }
                                $("div.app-modals div#modal-" + modalId).html(response.html);
                                $("div#" + modalId + "_modal").modal('show');
                            }
                            if (response.close_time) {
                                setTimeout(function() { 
                                    $("div#" + modalId + "_modal").modal("hide");
                                }, response.close_time);
                            }
                            if (response.location) {
                                setTimeout(function() { 
                                    window.location = response.href;
                                }, response.time);
                            }
                        } else {
                            App.toastr({message: response.message || 'There was an error while loading the modal. Please try again later', status: "error", title: "Opps!"});
                        }
                    },
                    error: function(errorXMLHttpRequest) {
                        App.toastr({message: errorXMLHttpRequest.responseJSON.message || 'There was an error while loading the modal. Please try again later', status: "error", title: "Opps!"});
                    }
                });
            }
    }
    function changeLanguage(lang){
        $.ajax({
            "url": buildUrl(window.location.origin, { path: "/change-language" }),
            "method": "POST",
            "data": JSON.stringify({
                d: App.encrypt(JSON.stringify({lang})), 
                k: App.getKey(), 
            }),
            "headers": {
                "Content-type": "application/json"
            },
            "success": function(response){
                if(response.status){
                    location.reload();
                }
                
            },
            "error": function(xhr, status, error) {
                console.error({message:"AJAX request failed: ", xhr , status, error});
            }
        });
    }
    return {
        init: function() {
            App.startBar();
            getAuthPublicKey(publicKey => {
                if (publicKey) {
                    authDecryptKey(publicKey, response => {
                        if (response.status) {
                            App.stopBar();
                        }
                    });
                }
            });                   
        },
        setCookie,
        getCookie,
        authDecryptKey,
        getAuthPublicKey,
        startBar: function() { $("body").addClass("page-loading") },
        stopBar: function() { $("body").removeClass("page-loading") },
        refreshCsrfToken,
        randomString,
        changeLanguage,
        toastr (data) {
            toastr.options = {
                "closeButton": true,
                "debug": false,
                "newestOnTop": true,
                "progressBar": true,
                "positionClass": "toastr-top-right",
                "preventDuplicates": false,
                "showDuration": "300",
                "hideDuration": "1000",
                "timeOut": "5000",
                "extendedTimeOut": "1000",
                "showEasing": "swing",
                "hideEasing": "linear",
                "showMethod": "fadeIn",
                "hideMethod": "fadeOut"
            };
            let {message, status, options, title, callback} = data;
            if(options){
                toastr.options  = options;
            }
            if (status == "success") toastr.success(message, title);
            if (status == "error") toastr.error(message, title);
            if (status == "warning") toastr.warning(message, title);
            if (status == "info") toastr.info(message, title);
            if(callback){
                callback();
            }
            return true;
        },
        encrypt: encryptedData => {
            const iv = CryptoJS.lib.WordArray.random(16);
            const encrypted = CryptoJS.AES.encrypt(encryptedData, CryptoJS.enc.Utf8.parse(runtimeConfig.encryptKey), { iv: iv });
            const ivHex = iv.toString(CryptoJS.enc.Hex);
            return ivHex + ':' + encrypted.toString();
        },
        decrypt: encryptedData => {
            const parts = encryptedData.split(':');
            const iv = CryptoJS.enc.Hex.parse(parts[0]);
            const decrypted = CryptoJS.AES.decrypt(parts[1], CryptoJS.enc.Utf8.parse(runtimeConfig.encryptKey), { iv: iv });
            return decrypted.toString(CryptoJS.enc.Utf8);
        },
        getKey: () => runtimeConfig.encryptedAesKey || "",
        getPublicKey: () => runtimeConfig.publicKey || "",
        buildUrl,
        loadModal,
        loadPage,
        getData,
        postData        
    };
})();

if (typeof module !== "undefined" && typeof module.exports !== "undefined") {
    module.exports = App;
}

function init(){
    App.init();
    const jwt = App.getCookie("jwt");
    $.ajaxSetup({
        headers: {
            'CSRF-Token': window.csrfToken,
            ...(jwt ? { 'Authorization': "Bearer " + jwt } : {})
        },
        cache: false
    });
    $(document).ajaxError(function(error, response) {
        if(response.message){
            App.toastr({message: response.message, status: "error", title: "Opps!"});
        }
    });
    const socket = io({ upgrade: false, transports: ['websocket'] });
    const pusher = new Pusher(runtimeConfig.pusher.key, { cluster: runtimeConfig.pusher.cluster });

    $(document).on("click", "a", function(event) {
        var href = $(this).attr('href');
        var smooth = $(this).hasClass("disable-smooth");
        if (!smooth && href && (href.includes(window.location.host) || href == "/" || href == window.location.origin)) {
            event.preventDefault();
            href = href.replace(window.location.origin, "").replace("/", "");
            if(href || href == "" || href == "/"){
                console.log(href);
                App.loadPage(href, true);
            }
        }
    })
    $(document).on("click", ".load-modal", function(event) {
        var e = $(this).attr("modal-url");
        var a = $(this).attr("modal-data");
        var b = $(this).attr("modal-style");
        var params = e.split(",");
        event.preventDefault();
        App.loadModal({ type: params[0], action: params[1] }, a, b)
    })
    window.onpopstate = function(event) {
        var url = window.location.href;
        if (url.indexOf("#") === -1) {
            var path = url.replace(window.location.origin + "/", "");
            if(path == "" || path == "/"){
                path = "home";
            }
            App.loadPage(path);
        }
    };
    setInterval(App.refreshCsrfToken, 5 * 60 * 1000);
    // socket.on("test", function(data){
    //     //console.log(data);
    // });
    // var channel = pusher.subscribe("console");
    // channel.bind("log", (data) => {
        
    // });
    
}

window.jQuery?$(document).ready(init):window.onload=init;
