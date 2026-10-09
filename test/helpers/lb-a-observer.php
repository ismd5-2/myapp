<?php
$base=$argv[1];$stop=$argv[2];$out=$argv[3];
@unlink($stop);
$count=0;$errors=0;
$context=stream_context_create(['http'=>['timeout'=>3,'ignore_errors'=>true]]);
$deadline=microtime(true)+600;
while(!is_file($stop) && microtime(true)<$deadline){
 $body=@file_get_contents($base.'/api/system/health',false,$context);
 $r=json_decode($body ?: '',true);
 if(strpos($http_response_header[0] ?? '', ' 200 ')===false || ($r['status'] ?? '')!=='ok')$errors++;
 $count++;
 usleep(500000);
}
file_put_contents($out,json_encode(['requests'=>$count,'errors'=>$errors]));
exit($errors?1:0);
